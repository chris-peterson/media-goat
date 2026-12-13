# Connect TMDb

Movies and TV shows get their search, posters and backdrop art from
[TMDb](https://www.themoviedb.org), which needs a free key. With it, empty
cells also suggest the decade's most-voted titles of their criterion, and the
add panel lists them before you type (see Suggestions in
[Using media-goat](using.md)). Albums work without a key.

## Get a key

1. [Sign up](https://www.themoviedb.org/signup) for a TMDb account.
2. Open [Settings → API](https://www.themoviedb.org/settings/api) and request
   a key. Choose **Developer**; a personal, non-commercial media catalog is an
   accurate description.
3. Copy the **API Key**. The longer **API Read Access Token** works too.

## Add it to media-goat

Create a file named `.env` beside the `justfile`, holding one line:

```bash
TMDB_API_KEY=paste-your-key-here
```

Restart media-goat. Its startup line should end with `TMDb: on`.

`.env` is kept out of git, and the key never leaves the server or lands in
the cache.

## If it doesn't work

| What you see | What to do |
|--------------|------------|
| `TMDb: off` at startup | Check that `.env` sits beside the `justfile` and the line reads `TMDB_API_KEY=` with no spaces, then restart. |
| "tmdb unreachable: TMDb 401" | TMDb rejected the key. Copy it again, whole. |
| A criterion gets no suggestions | It names no TMDb genre, and TMDb has no keyword by that exact name with well-known titles. Superlatives depend on how TMDb's users tagged titles: "heist" finds plenty, "car chase" almost none. |

Without a key you can still add movies and shows by typing a title and year
(**Enter it by hand** in any cell); they just won't have art.

---

This product uses the TMDB API but is not endorsed or certified by TMDB.
