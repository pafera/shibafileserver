# Camera upload from Android

`scripts/termux/camera-upload.sh` uploads new photos and videos with `pfs`. It
runs in [Termux](https://termux.dev), and also on Linux and macOS.

1. Build `pfs` on the device, or for it, and put it on `PATH`.
2. On the server, run `shibafileserver newtoken`, set the level to `write` and
   add the printed entry to `tokens` in the configuration file.
3. Copy `scripts/termux/pfs-camera-upload.conf.example` to
   `~/.config/pfs-camera-upload.conf`, run `chmod 600` on it, and set
   `PFS_SERVER`, `PFS_TOKEN` and, for `https://`, `PFS_PIN`.
4. In Termux, run `termux-setup-storage` once, then try
   `scripts/termux/camera-upload.sh --dry-run`.
5. `scripts/termux/install-scheduler.sh 60` runs it about every hour. It needs
   the `termux-api` package and the Termux:API app.

A file goes to `/Camera/<device>/<year-month>/`. The script records the size
and time of each uploaded file in `~/.local/state/pfs-camera-upload/` and does
not send it again. It keeps the originals unless `DELETE_AFTER_UPLOAD=1`. The
comment at the top of the script describes every setting.
