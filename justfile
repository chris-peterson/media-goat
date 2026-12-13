port := env("PORT", "4747")

# What this is, and every recipe there is
[private]
default:
    @echo ""
    @echo "  media-goat: your greatest-of-all-time movies, shows and albums, by decade and criterion"
    @echo ""
    @echo "  New here?   just install, then just demo   (opens jack and jill's sample picks)"
    @echo ""
    @just --list --unsorted --list-heading '' --list-prefix '    '
    @echo ""
    @echo "  The view runs on http://127.0.0.1:{{port}}. Set TMDB_API_KEY in .env for movie and TV search and art, EMBY_URL and EMBY_API_KEY for Emby."
    @echo ""

# Install the one dependency (a KDL parser)
[group('start here')]
install:
    npm install

# Changes and new profiles persist in .demo/ across restarts; the committed samples never change.
# Serve the sample profiles from a working copy in .demo/
[group('start here')]
demo:
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p .demo/profiles data/cache
    # Seed only what's missing, so profiles made during the demo survive a restart.
    for f in data/profiles/*.kdl; do [ -e ".demo/profiles/$(basename "$f")" ] || cp "$f" .demo/profiles/; done
    [ -e .demo/cache ] || ln -s "$PWD/data/cache" .demo/cache
    echo "demo data: $PWD/.demo (just demo-reset starts it over)"
    MEDIA_GOAT_DATA="$PWD/.demo" PORT={{port}} node server/index.js

# Throw away the demo's working copy; the next just demo starts from the samples
[group('start here')]
demo-reset:
    rm -rf .demo

# Serve your own profiles from ./data (or MEDIA_GOAT_DATA)
[group('use it')]
run:
    PORT={{port}} node server/index.js

alias serve := run

# Run the test suite
[group('develop')]
test:
    node --test tests/

# Rebuild the sample profiles from scripts/samples/picks.txt and catalog.json
[group('develop')]
samples:
    node scripts/samples/make.js

# Show spec coverage from STATUS.md; refresh it with /sextant:spec-status in Claude Code
[group('develop')]
spec:
    @grep -E '^\*\*(Last audit|Coverage)' STATUS.md
    @sed -n '/^## Status by category/,/^## /p' STATUS.md | grep '^|'

# Preview the docs site locally
[group('develop')]
docs:
    cp SPEC.md docs/SPEC.md
    npx docsify-cli serve docs --open
