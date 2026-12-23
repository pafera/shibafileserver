#!/usr/bin/env bash
#
# install-linux.sh — Build, strip, and install shibafileserver for Linux.
#
# Builds with `shibac build --release` and installs to ${HOME}/bin/shibafileserver.
#
# `SHIBAC` names the compiler (default: `shibac` on PATH), `DEST` the
# installed file.
#
# Usage:
#   ./scripts/install-linux.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

DEST_BINARY="${DEST:-${HOME}/bin/shibafileserver}"
SOURCE_BINARY="${PROJECT_ROOT}/target/shiba/release/shibafileserver"

cd "${PROJECT_ROOT}"

echo "==> Building binary (shibac build --release)..."
"${SHIBAC:-shibac}" build --release

if [[ ! -x "${SOURCE_BINARY}" ]]; then
  echo "error: built binary not found at ${SOURCE_BINARY}" >&2
  exit 1
fi

echo "==> Installing to ${DEST_BINARY}..."
mkdir -p "$(dirname "${DEST_BINARY}")"
cp "${SOURCE_BINARY}" "${DEST_BINARY}"

# Strip the copy, so the build tree's binary keeps its symbols.
echo "==> Stripping symbols..."
strip "${DEST_BINARY}"

echo "==> Done. Installed shibafileserver to ${DEST_BINARY}"
