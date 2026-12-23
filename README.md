# ShibaFileServer

A web file server in one binary. Point it at a folder and browse, search,
edit, upload and share the files from any browser.

It is written in [shiba](https://github.com/pafera/shibalang). It is a
port of PaferaFileServer, a Rust program, with the same HTTP API under new
names.

## Features

- **Files**: list, sort, upload (resumable), rename, batch rename, move, copy,
  duplicate, edit text (CodeMirror), compare and restore older versions, undo.
- **Trash**: a delete renames the file to `*.deleted`; the trash is emptied by
  age.
- **Search** by name, content, size and date, with an in-memory index of names
  and of content.
- **Media**: thumbnails, slideshow, EXIF data, tags and ratings, rotate and
  crop, conversion of images, audio and video, CBZ and EPUB reader, previews of
  office documents.
- **Archives**: read ZIP and tar archives, extract and create them, download a
  selection as a ZIP stream.
- **Sharing**: share links with an expiry and a password, upload-only drop
  boxes, signed download links.
- **Maintenance**: duplicate finder, disk usage, checksums, quotas, audit log,
  background jobs, health and Prometheus metrics.
- **Access**: read, write, admin and shell levels, named accounts confined to a
  folder, API tokens, a second factor (TOTP), TLS, folder policies.
- **Other machines**: find servers in the local network, send files to them,
  synchronise with rsync, WebDAV (`/dav`), and `pfs`, a command line client.

Thumbnails, conversion, office previews and rsync need [external
tools](docs/configuration.md#external-tools). Without a tool, its feature is
off and the rest works.

## Build

You need:

- `shibac` 0.2.2 or later, from
  [shibalang](https://github.com/pafera/shibalang)
- a C compiler, for the linker
- OpenSSL 3 with its headers and `pkg-config`
  (`brew install openssl pkgconf`, `apt install libssl-dev pkg-config`)

```sh
git clone https://github.com/pafera/shibafileserver
cd shibafileserver
shibac build --release
```

The result is `target/shiba/release/shibafileserver` and the client
`target/shiba/release/pfs`. The browser files are inside the server binary; the
build needs no Node. `scripts/install-macos.sh` and `scripts/install-linux.sh`
build and copy the server to `~/bin`.

## Quick start

Store a write password, then serve a folder:

```sh
mkdir -p ~/.config/shibafileserver
echo '{}' > ~/.config/shibafileserver/shibafileserver.cfg
shibafileserver setpassword write        # reads the password from stdin
shibafileserver serverroot=$HOME/Public
```

Open the URL that the server prints. The server now uses TLS with a certificate
that it made itself, so the browser shows a warning; compare the fingerprint
with the one in the terminal.

For a first look on your own machine only:

```sh
shibafileserver serverroot=$HOME/Public ip=127.0.0.1
```

> **Important:** with `serverroot=` and no password, the server listens on all
> network interfaces, without TLS, and everybody who can reach it can read the
> folder. Nobody can write until a write password exists. Set a password or
> `ip=127.0.0.1`. See [Security](docs/configuration.md#security).

`shibafileserver doctor` shows the configuration in effect.
`shibafileserver install-service` prints a launchd or systemd unit.

## The `pfs` client

```sh
export PFS_SERVER=https://192.168.1.20:9999
export PFS_TOKEN=...      # from `shibafileserver newtoken`
export PFS_PIN=...        # the certificate fingerprint
pfs ls /
pfs put photo.jpg /Pictures
```

`pfs --help` lists every command. [Camera upload](docs/camera-upload.md) uses
it to back up the photos of an Android phone.

## Documentation

- [Configuration](docs/configuration.md): every key and flag, security, files
- [Compatibility](docs/compatibility.md): what differs from PaferaFileServer
- [Architecture](docs/architecture.md): how the code is organised
- [Contributing](CONTRIBUTING.md): tests, checks and the frontend build

## Platforms

macOS and Linux. There are scripts for Termux on Android and for Windows
(`scripts/install-windows.ps1`); they are not tested regularly.

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE). Bundled software is listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
