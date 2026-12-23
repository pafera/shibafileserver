#!/data/data/com.termux/files/usr/bin/env bash
#
# camera-upload.sh — upload new camera-roll photos/videos to a
# shibafileserver (or ShibaFileServer), via the `pfs` CLI.
#
# Written for Termux (Android) but plain POSIX/bash otherwise, so it
# also runs unmodified on Linux/macOS for testing (see
# docs/camera-upload.md).
#
# Usage:
#   ./camera-upload.sh [--dry-run]
#
# Configuration is environment variables, either exported by the caller
# or sourced from a config file (see CONFIG_FILE below) so
# termux-job-scheduler can invoke this with no arguments:
#
#   PFS_SERVER        base URL, e.g. https://192.168.1.20:9999 (required)
#   PFS_TOKEN         API token from `shibafileserver newtoken` (required)
#   PFS_PIN           certificate fingerprint, required for https:// (see
#                     `pfs`'s own --pin/PFS_PIN)
#   PFS_BIN           path to the `pfs` binary (default: "pfs" on PATH)
#   CAMERA_DIRS       colon-separated list of local directories to scan
#                     (default: "$HOME/storage/dcim/Camera")
#   REMOTE_BASE       remote folder new uploads land under (default: "/Camera")
#   DEVICE_NAME       subfolder under REMOTE_BASE identifying this device
#                     (default: `getprop ro.product.model`, else `hostname`)
#   UPLOAD_EXTENSIONS space-separated, case-insensitive, no dots
#                     (default: see EXTENSIONS below)
#   DELETE_AFTER_UPLOAD  "1" to remove the local file once the upload is
#                     confirmed (default: "0" — never deletes camera
#                     originals unless explicitly opted in)
#   MIN_AGE_SECONDS   skip files newer than this (default: 60) — a photo
#                     Camera is still writing has a moving mtime; this is
#                     not a lock, just a debounce
#   STATE_DIR         where the "already uploaded" ledger and lockfile
#                     live (default: "$HOME/.local/state/pfs-camera-upload")
#   CONFIG_FILE       shell file sourced before all of the above are read,
#                     for termux-job-scheduler's argument-less invocation
#                     (default: "$HOME/.config/pfs-camera-upload.conf",
#                     silently skipped if absent)
#
# Idempotency: every file that uploads successfully is recorded in
# STATE_DIR/uploaded.tsv keyed by "size:mtime" (both cheap `stat` fields,
# no hashing needed on every run). A rename or move within CAMERA_DIRS
# keeps the same size and mtime, so a renamed file that was already
# uploaded is recognized and skipped rather than uploaded a second time
# under its new name. The record is written only *after* `pfs put`
# reports success, so a run interrupted mid-upload (killed, network
# drop, battery cut) simply retries that file next time — nothing is
# marked done until the server has confirmed it.

set -euo pipefail

CONFIG_FILE="${CONFIG_FILE:-$HOME/.config/pfs-camera-upload.conf}"
if [ -f "$CONFIG_FILE" ]; then
  # shellcheck source=/dev/null
  . "$CONFIG_FILE"
fi

PFS_BIN="${PFS_BIN:-pfs}"
CAMERA_DIRS="${CAMERA_DIRS:-$HOME/storage/dcim/Camera}"
REMOTE_BASE="${REMOTE_BASE:-/Camera}"
UPLOAD_EXTENSIONS="${UPLOAD_EXTENSIONS:-jpg jpeg png heic heif gif webp dng cr2 nef arw mp4 mov 3gp mkv webm}"
DELETE_AFTER_UPLOAD="${DELETE_AFTER_UPLOAD:-0}"
MIN_AGE_SECONDS="${MIN_AGE_SECONDS:-60}"
STATE_DIR="${STATE_DIR:-$HOME/.local/state/pfs-camera-upload}"

if [ -z "${DEVICE_NAME:-}" ]; then
  if command -v getprop >/dev/null 2>&1; then
    DEVICE_NAME="$(getprop ro.product.model 2>/dev/null || true)"
  fi
  if [ -z "${DEVICE_NAME:-}" ]; then
    DEVICE_NAME="$(hostname 2>/dev/null || echo device)"
  fi
fi
# Collapse whitespace/slashes so DEVICE_NAME is safe as one path component.
DEVICE_NAME="$(printf '%s' "$DEVICE_NAME" | tr -c 'A-Za-z0-9._-' '-')"

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

if [ -z "${PFS_SERVER:-}" ] || [ -z "${PFS_TOKEN:-}" ]; then
  echo "camera-upload: PFS_SERVER and PFS_TOKEN must be set (env or $CONFIG_FILE)" >&2
  exit 1
fi
export PFS_SERVER PFS_TOKEN
if [ -n "${PFS_PIN:-}" ]; then
  export PFS_PIN
fi

if ! command -v "$PFS_BIN" >/dev/null 2>&1; then
  echo "camera-upload: pfs binary not found ($PFS_BIN) — build/install it first" >&2
  exit 1
fi

mkdir -p "$STATE_DIR"
STATE_FILE="$STATE_DIR/uploaded.tsv"
touch "$STATE_FILE"
LOCK_FILE="$STATE_DIR/lock"

# Every cleanup path (lock, temp files) runs from this one handler —
# `trap ... EXIT` overwrites any earlier registration, so a second `trap`
# call later in the script would silently drop this one if it were set
# separately.
LOCK_MKDIR_USED=0
ensured_dirs_file=""
PUT_LOG=""
cleanup() {
  [ -n "$ensured_dirs_file" ] && rm -f "$ensured_dirs_file"
  [ -n "$PUT_LOG" ] && rm -f "$PUT_LOG"
  [ "$LOCK_MKDIR_USED" -eq 1 ] && rmdir "$LOCK_FILE.d" 2>/dev/null
  return 0
}
trap cleanup EXIT

# One run at a time: a scheduler firing while the previous run is still
# uploading a large video must not start a second pass over the same
# ledger. flock is present on Termux (util-linux) and Linux; macOS/BSD
# (used only for local testing, see docs/camera-upload.md) lacks
# it, so this falls back to a plain mkdir lock there.
if command -v flock >/dev/null 2>&1; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    echo "camera-upload: another run is already in progress" >&2
    exit 1
  fi
else
  if ! mkdir "$LOCK_FILE.d" 2>/dev/null; then
    echo "camera-upload: another run is already in progress" >&2
    exit 1
  fi
  LOCK_MKDIR_USED=1
fi

# GNU/toybox `date -d @epoch`, falling back to BSD/macOS `date -r epoch`
# (used when this script is exercised on a Mac for testing).
year_month_from_epoch() {
  date -d "@$1" +%Y-%m 2>/dev/null || date -r "$1" +%Y-%m
}

# Portable stat: GNU stat vs. BSD/macOS stat take different flags.
file_size() {
  stat -c%s "$1" 2>/dev/null || stat -f%z "$1"
}
file_mtime() {
  stat -c%Y "$1" 2>/dev/null || stat -f%m "$1"
}

is_already_uploaded() {
  # Key is "size:mtime" — see the idempotency note at the top of this file.
  # Matched as the exact first TSV field, not a substring search, so a
  # recorded file path that happens to contain another entry's key can
  # never produce a false "already uploaded".
  awk -F'\t' -v key="$1" '$1 == key { found = 1 } END { exit !found }' "$STATE_FILE" 2>/dev/null
}

mark_uploaded() {
  # key ("size:mtime"), the path at upload time (for a human reading the
  # ledger; never used for matching), upload timestamp.
  printf '%s\t%s\t%s\n' "$1" "$2" "$(date +%s)" >> "$STATE_FILE"
}

ensured_dirs_file="$(mktemp)"
PUT_LOG="$(mktemp)"

ensure_remote_dir() {
  local dir="$1"
  if grep -qxF "$dir" "$ensured_dirs_file" 2>/dev/null; then
    return 0
  fi
  # The exit status must come from `mkdir` itself, not from the `printf`
  # that follows it — appending to ensured_dirs_file always succeeds, so
  # putting it last in the function would mark a directory "ensured" even
  # when `pfs mkdir` failed.
  if "$PFS_BIN" mkdir "$dir" >"$PUT_LOG" 2>&1; then
    printf '%s\n' "$dir" >> "$ensured_dirs_file"
    return 0
  fi
  return 1
}

# Build the find(1) extension filter once.
find_expr=()
first=1
for ext in $UPLOAD_EXTENSIONS; do
  if [ "$first" -eq 0 ]; then
    find_expr+=(-o)
  fi
  find_expr+=(-iname "*.$ext")
  first=0
done

now="$(date +%s)"
uploaded=0
skipped=0
failed=0

IFS=':' read -r -a dirs <<< "$CAMERA_DIRS"
for dir in "${dirs[@]}"; do
  [ -d "$dir" ] || continue

  while IFS= read -r -d '' file; do
    size="$(file_size "$file")"
    mtime="$(file_mtime "$file")"

    age=$((now - mtime))
    if [ "$age" -lt "$MIN_AGE_SECONDS" ]; then
      continue
    fi

    if is_already_uploaded "${size}:${mtime}"; then
      skipped=$((skipped + 1))
      continue
    fi

    yearmonth="$(year_month_from_epoch "$mtime")"
    remotedir="$REMOTE_BASE/$DEVICE_NAME/$yearmonth"

    if [ "$DRY_RUN" -eq 1 ]; then
      echo "would upload: $file -> $remotedir"
      uploaded=$((uploaded + 1))
      continue
    fi

    if ! ensure_remote_dir "$remotedir"; then
      echo "camera-upload: could not create $remotedir:" >&2
      sed 's/^/  /' "$PUT_LOG" >&2
      failed=$((failed + 1))
      continue
    fi

    if "$PFS_BIN" put "$file" "$remotedir" >"$PUT_LOG" 2>&1; then
      mark_uploaded "${size}:${mtime}" "$file"
      uploaded=$((uploaded + 1))
      if [ "$DELETE_AFTER_UPLOAD" = "1" ]; then
        rm -f "$file"
      fi
    else
      echo "camera-upload: upload failed for $file:" >&2
      sed 's/^/  /' "$PUT_LOG" >&2
      failed=$((failed + 1))
    fi
  done < <(find "$dir" -type f \( "${find_expr[@]}" \) -print0)
done

echo "camera-upload: $uploaded uploaded, $skipped already uploaded, $failed failed$( [ "$DRY_RUN" -eq 1 ] && echo ' (dry run)' )"

if [ "$failed" -gt 0 ]; then
  exit 1
fi
