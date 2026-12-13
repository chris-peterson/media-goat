# media-goat

**[Read the docs](docs/README.md)**

Your greatest-of-all-time movies, TV shows and albums, as a grid of decades
and criteria, with a blended view for deciding what to put on together.
How to use it, including getting API keys, is in the docs; this page is for
working on the code.

## Develop

```sh
just install   # one dependency: a KDL parser
just demo      # serve the samples from a working copy in .demo/ (just demo-reset to start over)
just test      # the whole suite; no network needed
just docs      # preview the docs site
```

Bare `just` lists every recipe. Requirements are in [SPEC.md](SPEC.md) and
their coverage in [STATUS.md](STATUS.md), both kept with
[sextant](https://github.com/chris-peterson/sextant). Layout and the
invariants that are easy to break are in [AGENTS.md](AGENTS.md).

## External services

Every outside call goes through the server; the page in the browser talks only
to `127.0.0.1`. Responses and images are cached under `data/cache/`.

| Service | What media-goat uses it for | Auth | Limits and terms | Code |
|---------|-----------------------------|------|------------------|------|
| [TMDb API](https://developer.themoviedb.org) | Movie and TV search; details for a pick (IMDb id, a show's first and last aired years); backdrop and poster URLs; suggestions and the add panel's list, from `discover` by genre or keyword and decade, most voted first | `TMDB_API_KEY`: a v3 key (sent as `api_key`) or a v4 read token (sent as a bearer header), told apart by length | Free for non-commercial use; the [terms](https://www.themoviedb.org/api-terms-of-use) require attribution wherever TMDb data is shown. The docs' TMDb page carries the line; the app does not, which is fine for personal use but needs revisiting before sharing it more widely | `server/providers/tmdb.js` |
| TMDb images (`image.tmdb.org`) | The backdrop and poster files themselves, through `/api/image` | None | Same terms | `server/index.js` (`serveImage`, `serveArt`) |
| [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API) | Album search: release groups of primary type Album, never tracks | None, but a [meaningful User-Agent](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) naming the project is required | At most one request a second; a 503 means slow down. The provider queues requests and backs off | `server/providers/musicbrainz.js` |
| [Wikidata Query Service](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service) | Music suggestions and the add panel's album list: the genre a criterion names, and each decade's best-known studio albums of it (most Wikipedia articles), with their MusicBrainz release groups | None, but a User-Agent naming the project is asked for | A query may run 60 seconds at most, and clients should keep to a few at once; the provider runs three and waits out a 429. A genre's albums come in one query for every decade, since a decade at a time can time out | `server/providers/wikidata.js` |
| [ListenBrainz API](https://listenbrainz.readthedocs.io/en/latest/users/api/popularity.html) | Ranking those albums: listens per release group (`/1/popularity/release-group`) | None for reads; the project User-Agent is sent | A per-client limit reported in `X-RateLimit-*` headers; the provider sends one request at a time and waits out the window | `server/providers/listenbrainz.js` |
| [Emby](https://dev.emby.media) (your own server) | Matching picks to the library; playing a title on an Emby client; saving GOAT playlists; listing library titles, genres and play counts for a cell or the matrix editor | `EMBY_URL` and `EMBY_API_KEY` (sent as an `X-Emby-Token` header); optional `EMBY_USER`, the account for playlists of profiles with no same-named Emby user | Your server, on your network. The library is read whole and held in memory for five minutes; nothing from Emby is written to disk | `server/providers/emby.js` |
| [Cover Art Archive](https://coverartarchive.org) | Album covers, by release-group id (`/release-group/<mbid>/front-500`), through `/api/image` | None | Redirects to `archive.org`; a release group with no cover returns 404 | `server/providers/musicbrainz.js` (`coverUrl`) |

IMDb itself is never called: the app links to `imdb.com/title/<id>` using the
id TMDb supplies. `/api/image` fetches only from `image.tmdb.org` and
`coverartarchive.org`, so it can't be used to reach anything else.
`/api/emby/image` fetches only item art from the configured Emby server.

## Roadmap

Not yet committed, so not in the spec:

- An Emby plugin or launcher that runs on Apple TV as a home screen. The
  keyboard-driven grid is meant to carry over to a remote. (Playing on an
  Emby client from media-goat is in the spec: `EMBY-03`.)
- Find similar.
- IMDb's bulk datasets (genres and vote counts) as an offline suggestion
  source.

## License

MIT
