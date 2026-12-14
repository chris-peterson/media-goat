# Your data

## Where it lives

Each profile is one plain-text file in `data/profiles/`, named for the
profile: `data/profiles/jill.kdl`. To keep profiles somewhere else, such as a
synced folder, set `MEDIA_GOAT_DATA` to a folder; media-goat reads
`profiles/` inside it.

```bash
MEDIA_GOAT_DATA=~/Documents/media-goat just run
```

Cached search results and images go in `data/cache/`. Deleting that folder is
safe; it fills again as you browse.

Back up `data/profiles/` and you've backed up everything.

## The file format

Profiles are written in [KDL](https://kdl.dev), a format meant to be read and
edited by people. A cell looks like this:

```text
profile jill name=Jill
matrix movie {
	decades 1970 1980 1990 2000 2010 2020
	criteria drama "biggest cry" romance
	cell decade=1990 criterion=drama {
		entry title="The Shawshank Redemption" year=1994 tmdb=278 imdb=tt0111161 added="2026-01-31T23:00:00Z"
		entry title="Good Will Hunting" year=1997 tmdb=489 imdb=tt0119217 added="2026-01-30T21:00:00Z"
		history {
			event at="2026-01-30T21:00:00Z" action=add rank=1 title="Good Will Hunting" year=1997 tmdb=489 imdb=tt0119217
			event at="2026-01-31T23:00:00Z" action=add rank=1 title="The Shawshank Redemption" year=1994 tmdb=278 imdb=tt0111161
		}
	}
}
```

- **The order of `entry` lines is the ranking.** The first entry is the GOAT.
- **`matrix`** is one of `movie`, `tv` or `music`.
- **An entry** can carry:

  | Field | For |
  |-------|-----|
  | `title` | Every pick |
  | `year` | Movies and albums |
  | `aired-from`, `aired-to` | Shows; leave out `aired-to` while a show is still on |
  | `artist` | Albums |
  | `tmdb`, `imdb` | Movies and shows |
  | `mbid` | Albums: the MusicBrainz release-group id |
  | `backdrop`, `poster` | Art URLs, filled in by search, or the cover art entered by hand |
  | `link` | A page about the pick, entered by hand; the title page links to it |
  | `added` | When it went in the stack |

- **`history`** records each add, move and removal.

## Editing by hand

You can edit a profile in any text editor while media-goat is stopped, or
while it runs: it reads the file fresh on every change. Typical edits are
reordering entries, fixing a title, or adding a `tmdb` id so a hand-entered
pick gets art.

> [!WARNING]
> **media-goat rewrites the whole file when it saves.** It writes every
> profile in the same fixed order so that changes are easy to compare, so
> comments and custom spacing you add by hand are dropped the next time you
> change something in the app.

### When a file has a mistake

If a profile doesn't parse, media-goat shows it in the profile menu as
"(file has an error)" with the file, line and column. It won't save over that
file until you fix it, so a typo never costs you your picks.
