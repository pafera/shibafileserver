#!/bin/bash
# Checks the committed frontend bundle (assets/) and the files the browser
# receives verbatim.
#
# - `scripts/build-js.mjs --check` rebuilds assets/ and src/js/generated/
#   in memory and fails unless the committed files are byte-identical — a
#   stale bundle, a drifted table or a different esbuild all show up here
#   — and re-runs the module-graph checks (no lazy module in index.js, the
#   foundation imports nothing outside it, no orphan module, no duplicate
#   export).
# - V8 (`node --check`) confirms each served script parses.

set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

if ! command -v node >/dev/null 2>&1; then
    printf '⚠ node not found — cannot check the bundle\n'
    exit 0
fi

if [ -d node_modules/esbuild ]; then
    if ! node scripts/build-js.mjs --check; then
        printf '✗ assets/ is not what src/js/ builds to — run `npm run build:js`\n'
        exit 1
    fi
else
    printf '⚠ esbuild not installed (npm ci) — skipping the rebuild comparison\n'
fi

for bundle in assets/index.js assets/lazy.js; do
    if ! node --check "$bundle"; then
        printf '✗ %s does not parse\n' "$bundle"
        exit 1
    fi
done

printf '✓ index.js and lazy.js parse\n'

# The service worker ships too, and NOTHING else checks it. It is not a
# `src/js/` module — it runs in its own global, so it is deliberately
# outside the bundle — which means esbuild never sees it, and a syntax
# error in it would first be noticed by a browser silently declining to
# install the app.
if ! node --check src/sw.js; then
    printf '✗ src/sw.js does not parse\n'
    exit 1
fi

printf '✓ service worker parses\n'

# Same argument for the manifest: it is embedded verbatim, so a trailing
# comma ships and the browser rejects the whole file, which presents as
# "install to home screen stopped being offered".
if ! node -e 'JSON.parse(require("fs").readFileSync("src/manifest.webmanifest","utf8"))'; then
    printf '✗ src/manifest.webmanifest is not valid JSON\n'
    exit 1
fi

printf '✓ web app manifest parses\n'

# Dead top-level functions.
#
# Declaration + zero other mentions across the modules and the page
# template = dead. A name mentioned
# anywhere else (including inside a string, which is how the delegated
# `data-action` registry dispatches) counts as live, so this errs
# toward keeping.
DEAD=$(node -e '
const fs = require("fs");
const files = process.argv.slice(1);
const uses = new Map();
const declared = [];
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  for (const [name] of text.matchAll(/[A-Za-z_$][\w$]*/g)) uses.set(name, (uses.get(name) || 0) + 1);
  if (!file.endsWith(".js")) continue;
  for (const m of text.matchAll(/^(?:export )?(?:async )?function ([A-Za-z_$][\w$]*)/gm)) declared.push([file, m[1]]);
}
for (const [file, name] of declared) if (uses.get(name) <= 1) console.log(`${file}: ${name}`);
' src/js/*.js src/js/lazy/*.js src/features/page.shiba)

if [ -n "$DEAD" ]; then
    printf '✗ dead top-level function(s) — declared and never referenced:\n%s\n' "$DEAD"
    exit 1
fi

printf '✓ no dead top-level functions\n'

# Function length.
#
# 250 is the ceiling, not a target. It is loose enough that a genuine
# switch statement over every hotkey fits, and tight enough that a
# function holding four unrelated jobs does not. The fix when this trips
# is to lift a seam out — a markup builder, a listener, a parser — not
# to raise the number.
#
# Brace balance from a column-0 `function` line, which is exact for this
# codebase's style (no column-0 braces inside string literals).
LONG=$(awk '
    /^(export )?(async )?function [A-Za-z_$]/ {
        if (depth == 0) { name = $0; start = NR; depth = 0; tracking = 1 }
    }
    tracking {
        n = gsub(/{/, "{"); depth += n
        n = gsub(/}/, "}"); depth -= n
        if (depth == 0 && NR > start) {
            if (NR - start + 1 > 250) {
                printf "  %s:%d  %d lines\n", FILENAME, start, NR - start + 1
            }
            tracking = 0
        }
    }
' $(ls src/js/*.js src/js/lazy/*.js | grep -v codemirror))

if [ -n "$LONG" ]; then
    printf '✗ function(s) over 250 lines — split along a seam:\n%s\n' "$LONG"
    exit 1
fi

printf '✓ no function over 250 lines\n'
