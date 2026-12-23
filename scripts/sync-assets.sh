#!/bin/sh
# Stages every served asset into assets/, then writes the gzip copies the
# static routes hand a client that accepts gzip.
#
# `assets/` is the output directory: it is what `include_bytes` embeds, and
# nothing should be edited there. The sources are
#
#   src/js/                    the JS modules (`npm run build:js` bundles these)
#   src/index.css              the stylesheet
#   src/sw.js                  the service worker (outside the bundle on purpose)
#   src/manifest.webmanifest   the web app manifest
#   src/icon.svg               the app icon
#   src/qrcode.min.js          a library (see THIRD-PARTY-NOTICES.md)
#   src/codemirror.min.js      `npm run build:codemirror`
#
# assets/index.js and assets/lazy.js come from scripts/build-js.mjs, so run
# that first. `mtime=0` keeps the gzip output reproducible: a rerun that
# changes nothing changes no bytes.
set -eu
cd "$(dirname "$0")/.."

for name in index.css sw.js manifest.webmanifest icon.svg qrcode.min.js codemirror.min.js; do
    cp "src/$name" "assets/$name"
done

python3 - <<'PY'
import gzip
import os

for name in (
    "index.css",
    "index.js",
    "lazy.js",
    "qrcode.min.js",
    "codemirror.min.js",
    "manifest.webmanifest",
    "icon.svg",
    "sw.js",
):
    path = os.path.join("assets", name)
    with open(path, "rb") as handle:
        body = handle.read()
    with open(path + ".gz", "wb") as handle:
        handle.write(gzip.compress(body, 9, mtime=0))
    print("assets/%s.gz" % name)
PY
