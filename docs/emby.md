# Connect Emby

With an [Emby](https://emby.media) server on your network, media-goat can:

- **Play** a title it finds in your library, on any Emby app that's open
  (Apple TV, a phone, a browser), from the title's page.
- **Save a playlist** of a profile's movie or album GOATs into that person's
  Emby account, from the Movies or Music grid.
- **Show your library** in the add panel: what you own from that cell's
  decade, titles in the criterion's genre first, then the most played.
  Plays are everyone's on the server added together: a show counts its
  episodes, an album its tracks.
- **Suggest criteria** from your library's genres, under *Rows and columns*.
- **Suggest picks** right in the grid, with **Suggestions** on: an empty cell
  shows your most-played title for its criterion and decade (**Keep** takes
  it, **⋯** opens the add panel), and suggested columns follow your own,
  ready to add empty or with their titles.

## Get an API key

1. In Emby, open **Settings → Advanced → API Keys** (the server dashboard,
   as an administrator).
2. Choose **New API Key**, name it `media-goat`, and copy the key.

## Add it to media-goat

Add these lines to `.env` beside the `justfile`:

```bash
EMBY_URL=http://192.168.1.2:8096
EMBY_API_KEY=paste-your-key-here
# Optional: the Emby user who gets playlists for profiles with no Emby user of the same name
EMBY_USER=
```

Restart media-goat. Its startup line should end with `Emby: on`.

The key stays on the server: the page never sees it, and nothing from Emby is
written to disk.

## How titles are matched

A pick matches a library item by its TMDb, IMDb or MusicBrainz id, which Emby
records when it identifies your media. Picks without one fall back to title and
year, plus the artist for an album. The library is reread every five minutes,
so new additions show up shortly after Emby scans them.

## Playlists

**Save as Emby playlist** on the Movies or Music grid saves the GOAT of every
cell that's in your library, in grid order: decade by decade, criterion by
criterion. An album adds its tracks. Saving again replaces the playlist's
contents, so a pinned playlist stays pinned.

A playlist goes to the Emby user whose name matches the profile (jack's to
**Jack**), or to `EMBY_USER` when there isn't one. TV and blends have no
playlists: a playlist of whole shows would hold every episode.

## Playing

**Play** lists the Emby apps that accept remote control right now. Pick one and
it starts there: a movie plays, an album plays in track order, and a show
resumes at the next episode you haven't watched. With no app open, the title
opens in Emby's web app.

## If it doesn't work

| What you see | What to do |
|--------------|------------|
| `Emby: off` at startup | Check that `.env` has both `EMBY_URL` and `EMBY_API_KEY`, then restart. |
| "Emby unreachable at …" | Check the address and port, and that the server running media-goat can reach it. |
| "Emby 401 for …" | Emby rejected the key. Create a new one and copy it whole. |
| No **Play** on a title you own | Emby hasn't identified it (no TMDb or IMDb id) and its title or year differs. Fix the item's metadata in Emby. |
| No apps listed under **Play** | Open the Emby app on the device first; some apps only accept remote control while in the foreground. |
| "No Emby user is named …" | Create an Emby user with the profile's name, or set `EMBY_USER`. |
