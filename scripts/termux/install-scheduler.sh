#!/data/data/com.termux/files/usr/bin/env bash
#
# install-scheduler.sh — register camera-upload.sh as a periodic Termux
# job via `termux-job-scheduler` (from the termux-api package).
#
# Termux has no cron; termux-job-scheduler asks Android's JobScheduler to
# run a script periodically, subject to Android's own battery/Doze
# throttling — a period is a minimum, not a guarantee. This only
# registers the job; the Termux:API app and "Termux" must both have been
# granted the "Ignore battery optimizations" exemption for it to fire
# reliably, and Termux:Boot (if installed) is what re-registers it after
# a reboot — this script does not survive a reboot on its own.
#
# Usage:
#   ./install-scheduler.sh [period-minutes]
#
# period-minutes defaults to 60. Android's JobScheduler enforces a
# 15-minute floor regardless of what is asked for.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UPLOAD_SCRIPT="$SCRIPT_DIR/camera-upload.sh"
JOB_ID="${JOB_ID:-7742}"
PERIOD_MINUTES="${1:-60}"
PERIOD_MS=$((PERIOD_MINUTES * 60 * 1000))

if ! command -v termux-job-scheduler >/dev/null 2>&1; then
  echo "install-scheduler: termux-job-scheduler not found." >&2
  echo "  pkg install termux-api   (and install the Termux:API app from the" >&2
  echo "  same source you installed Termux from — F-Droid or Google Play" >&2
  echo "  builds cannot talk to each other's API app)." >&2
  exit 1
fi

if [ ! -x "$UPLOAD_SCRIPT" ]; then
  echo "install-scheduler: $UPLOAD_SCRIPT is missing or not executable" >&2
  exit 1
fi

echo "==> Registering job $JOB_ID: $UPLOAD_SCRIPT every ${PERIOD_MINUTES}m (network required, charging optional)"

# --persisted keeps the job across a process death (not a reboot — see
# the header comment); --network any is the minimum this feature needs,
# not "unmetered", because camera uploads over a hotspot or cellular Wi-Fi
# are a choice each user makes with PFS_SERVER/CAMERA_DIRS, not one this
# script should make for them. Pass --charging via CHARGING=1 if a
# battery-conscious device would rather only upload while plugged in.
extra_args=()
if [ "${CHARGING:-0}" = "1" ]; then
  extra_args+=(--requires-charging true)
fi

termux-job-scheduler \
  --job-id "$JOB_ID" \
  --period-ms "$PERIOD_MS" \
  --network any \
  --persisted true \
  "${extra_args[@]}" \
  --script "$UPLOAD_SCRIPT"

echo "==> Done. Edit $HOME/.config/pfs-camera-upload.conf to set PFS_SERVER/PFS_TOKEN"
echo "    (see docs/camera-upload.md), then check ~/.local/state/pfs-camera-upload/"
echo "    after the job's first run."
