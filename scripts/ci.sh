#!/bin/bash
# Runs every check and reports all failures at the end.
#
# `SHIBAC` names the compiler (default: `shibac` on PATH).
#
# Usage:
#   scripts/ci.sh            # everything
#   scripts/ci.sh --fast     # skip the frontend checks and the litmus suite

set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

SHIBAC="${SHIBAC:-shibac}"
FAST=0
[ "${1:-}" = "--fast" ] && FAST=1

FAILED=()

# Runs a step and goes on after a failure.
step() {
    local name="$1"
    shift

    printf '\n\033[1m━━━ %s\033[0m\n' "$name"

    if "$@"; then
        printf '\033[32m✓ %s\033[0m\n' "$name"
    else
        printf '\033[31m✗ %s\033[0m\n' "$name"
        FAILED+=("$name")
    fi
}

step "shibac fmt --check"     "$SHIBAC" fmt --check
step "shibac check"           "$SHIBAC" check
step "shibac test"            "$SHIBAC" test
step "shibac build --release" "$SHIBAC" build --release
step "conformance"         python3 conformance/run.py
step "stop test"           python3 conformance/stop_test.py

if [ "$FAST" -eq 0 ]; then
    if [ -d node_modules ]; then
        step "frontend bundle" bash scripts/check-bundle.sh
        step "codemirror bundle" npm run -s verify:codemirror
    else
        printf '\nskipped the frontend checks: run "npm ci" first\n'
    fi

    # The WebDAV litmus suite, when it is installed.
    if command -v litmus >/dev/null 2>&1; then
        run_litmus() {
            local test_root=$(mktemp -d)
            trap "rm -rf '$test_root'" RETURN

            ./target/shiba/release/shibafileserver \
                serverroot="$test_root" \
                ip=127.0.0.1 \
                port=9998 \
                enablewebdav=1 \
                noopen >/dev/null 2>&1 &
            local server_pid=$!
            sleep 1

            local result=0
            litmus http://127.0.0.1:9998 || result=$?

            kill "$server_pid" 2>/dev/null || true
            wait "$server_pid" 2>/dev/null || true

            return "$result"
        }

        step "webdav litmus" run_litmus
    fi
fi

printf '\n'

if [ ${#FAILED[@]} -eq 0 ]; then
    printf '\033[32m━━━ everything passed\033[0m\n'
    exit 0
fi

printf '\033[31m━━━ %d failed:\033[0m\n' "${#FAILED[@]}"
printf '  • %s\n' "${FAILED[@]}"
exit 1
