# Configuration

Settings come from a JSON file and from the command line. A command line value
wins. `shibafileserver doctor` prints the result.

```json
{
  "serverroot": "/srv/files",
  "writepassword": "change me",
  "readpassword": "change me too",
  "trashretentiondays": 90,
  "enablewebdav": true
}
```

The same as arguments: `shibafileserver serverroot=/srv/files enablewebdav`.
Objects such as `users` and `tokens` can only be in the file.

## Where the file is

The main file is `shibafileserver.cfg`. The configuration folder is the first of these:

1. `config=<folder or file>`, or the variable `SHIBAFILESERVER_CONFIG`
2. the working directory, if it has a configuration file
3. the folder of the executable, if it has one
4. `$XDG_CONFIG_HOME/shibafileserver`, or `~/.config/shibafileserver`, if it
   has one
5. otherwise the working directory: a first run

The other state files, the TLS certificate and the thumbnails
(`thumbdir`, default `thumbnails/`) are in the same folder. State files are
readable by their owner only (mode 0600). `shibafileserver backup [path]` packs
them into one archive, `shibafileserver restore <path>` brings them back.

A stylesheet `shibafileserver.css` in this folder is loaded after the built-in
one.

## Security

### What is open by default

The defaults are port 9999, all interfaces (`ip` is `0.0.0.0`) and no password.
What that means depends on the settings:

| `serverroot` | Credential | Result |
|---|---|---|
| not set | none | Serves your home folder on `127.0.0.1` only. If `ip` names all interfaces explicitly, the server does not start. |
| set | none | Listens on all interfaces without TLS. **Everybody who reaches it can read.** Nobody can write. |
| any | at least one | Every read needs a login. TLS is on. |

A *credential* is any of the four passwords, or an entry in `users` or
`tokens`. If only a read credential exists, nobody can write.

`enableprivatefiles` asks for a login even when there is no credential.

On a server without a credential, the page offers to set the first password.
That is possible from the same machine, or with the setup code that the server
prints at start.

### Levels

Each level includes the ones before it.

| Level | Password key | Allows |
|---|---|---|
| read | `readpassword` | list, download, search |
| write | `writepassword` | change files, make share links |
| admin | `adminpassword` | server settings, rsync, audit log |
| shell | `shellpassword` | run commands, only with `enableshellcommand` |

Set a password with `shibafileserver setpassword <level>`, which reads it from
stdin, or with `writepasswordfile=<path>` and the like. `writepassword=...` as
an argument works, but other local users can see it.

Passwords and tokens are stored as Argon2id hashes. Plain text in the file is
replaced by its hash at the next start.

Five failed logins in a minute from one address are refused for the rest of the
minute; ten failures lock the address out for 15 minutes.

### Accounts and tokens

```json
{
  "users": [
    {"name": "ann", "password": "...", "level": "write", "root": "/ann", "quotabytes": 10737418240}
  ],
  "tokens": [
    {"name": "backup", "token": "...", "level": "write", "root": "/backup", "expires": 0}
  ]
}
```

`root` confines the account to a folder below `serverroot`. `expires` is a whole
number of Unix seconds; 0 or no `expires` means never. A token with any other
`expires`, such as `"soon"` or `1.5`, is refused.
`"disabled": true` turns an entry off. `shibafileserver newtoken` makes a token.
A script sends a password or token in the header `X-Shiba-Password`.

### Second factor

`shibafileserver newtotp` makes a secret for an authenticator app; store it as
`totpsecret`. The shell level then needs a code. With `"totpscope": "write"`,
write and admin need it too. API tokens do not need a code.

### TLS

TLS is on as soon as a credential exists. The server makes a self-signed
certificate, `shibafileserver.crt` and `.key` in the configuration folder, and
prints its SHA-256 fingerprint. Put your own pair there to replace it. If TLS
cannot start, the server does not start.

`SHIBAFILESERVER_TLS_ENABLED=0` turns TLS off, for example behind a reverse proxy;
`SHIBAFILESERVER_TLS_ENABLED=1` turns it on without a credential.

Behind a proxy, set `basepath` if the server is not at the root of the host.
`X-Forwarded-For` is not used: the login limiter and the audit log see the
address of the proxy.

### Files that are not served

- A symbolic link that leaves `serverroot` is refused unless
  `allowsymlinktargetsoutsideroot` is set.
- The configuration and state files of the server are never served.
- A file `.shibapolicy` with `{"hidden": true}` or `{"readonly": true}` hides a
  folder or protects it from changes, with everything below it. A policy file
  that cannot be read counts as both.

### Trash

A delete renames the file to `<name>.deleted` in the same folder. The server
removes it for good after `trashretentiondays`. Only "delete permanently"
removes a file at once; `disablepermanentdelete` forbids it.

### Off until you turn it on

| Setting | What it opens |
|---|---|
| `enableshellcommand` | A shell login may run the programs that the list `allowed_commands` names, for example `["rsync", "ssh"]`. The list is empty by default, so nothing runs. This is not a sandbox. |
| `enablewebdav` | WebDAV under `/dav`, with HTTP Basic login. |
| `enableurldownload` | A writer may make the server fetch a URL. Private addresses are refused unless `urldownloadallowprivate` is 1. |
| `webhooks` | The server posts events to the URLs that you list. |
| `updatecheck` | 1 asks GitHub once a day for a newer release. |

### Other servers

"Nearby servers" tries every address of the local /24 network. It runs only when
somebody asks for it. The first connection to another server stores the
fingerprint of its certificate; a different certificate later is refused.
`shibafileserver peerpins` lists the stored fingerprints, and
`peerpins forget <ip[:port]>` drops one.

`/_fileapi/version` needs no login. It tells everybody the program and its
version, and clients in the local network also `hostname`, `rsyncuser` and
`rsyncport`. Whoever may read also gets the path of `serverroot`; on a server
without a credential that is everybody.

## Keys

Sizes are in bytes, rates in bytes per second.

### Server

| Key | Default | Meaning |
|---|---|---|
| `serverroot` | home folder | The folder to serve |
| `ip` | `0.0.0.0` | Address to listen on |
| `port` | 9999 | Port |
| `hostname` | name of the machine | Name that other servers see |
| `basepath` | | URL prefix, such as `/files` |
| `thumbdir` | `thumbnails` in the configuration folder | Thumbnail cache |
| `logformat` | `text` | `json` writes one object per line |
| `sessionmaxagehours` | 24 | How long a login lasts |
| `cors_origin` | | Value of `Access-Control-Allow-Origin` |
| `sessionkey` | random | Signs cookies and links; made at the first start |

### Trash and limits

| Key | Default | Meaning |
|---|---|---|
| `trashretentiondays` | 30 | Days until a deleted file is removed |
| `trashmaxbytes` | 0 | Size limit of the trash; 0 is no limit |
| `keepversions` | 10 | Older versions kept per overwritten file |
| `maxuploadbytes` | 10 GiB | Largest upload |
| `maxextractbytes` | 10 GiB | Largest unpacked archive |
| `disallowuploadtypes` | | List of file name extensions to refuse |
| `maxdownloadrate` | 0 | Limit for all downloads together |
| `maxdownloadrateperconn` | 0 | Limit for each download |
| `shapeloopback` | 0 | 1 limits local clients too |
| `diskalertpercent` | 5 | Free space below this makes the health page say "degraded" |

### Search

| Key | Default | Meaning |
|---|---|---|
| `searchindex` | 1 | 0 turns the name index off |
| `searchindexmaxentries` | 400000 | Largest name index |
| `searchindexrewalkminutes` | 5 | How often the index is checked |
| `contentindex` | 1 | 0 turns the content index off |
| `contentindexmaxmb` | 4 | Largest file in the content index, in MiB |
| `contentindexmaxtotalmb` | 64 | Largest content index, in MiB |
| `maxsearchresults` | 10000 | |
| `maxsearchseconds` | 300 | |
| `maxcontentsearchbytes` | 8 MiB | Larger files are not searched for content |
| `maxduplicategroups` | 2000 | |
| `maxduplicateseconds` | 120 | |

### Sharing and downloads

| Key | Default | Meaning |
|---|---|---|
| `sharemaxuploadbytes` | 1 GiB | Largest upload through a share link |
| `sharemaxdownloadbytes` | 20 GiB | Download volume of a share link per minute |
| `sharemaxconcurrentdownloads` | 6 | |
| `urldownloadmaxbytes` | 4 GiB | |
| `urldownloadtimeoutseconds` | 3600 | |
| `urldownloadallowhosts` | | If set, only these hosts |
| `urldownloadallowprivate` | 0 | 1 allows private addresses |

### Media and other tools

| Key | Default | Meaning |
|---|---|---|
| `thumbnailformat` | WebP | `jpg` makes JPEG thumbnails of images |
| `maxthumbnailbytes` | 1 GiB | Size of the thumbnail cache |
| `imageeditor`, `imageeditorargs` | | Program that "edit image" starts on the server |
| `rsyncuser`, `rsyncport` | port 22 | What other servers use for rsync to this one |
| `updatecheckurl` | GitHub releases | Where the update check looks |

### Webhooks

```json
{"webhooks": [{"url": "https://example.com/hook", "secret": "...", "events": ["upload"]}]}
```

`events` holds prefixes of action names; without it, every event is sent. With a
`secret`, the header `X-Shiba-Signature` has the HMAC of the body.

## Flags

A flag is off unless it is there. Write it bare on the command line, or as
`"name": true` in the file.

- **Forbid an action, also for admins:** `disabledelete`,
  `disablepermanentdelete`, `disablerename`, `disablemove`, `disablecopy`,
  `disableduplicate`, `disablenewfolder`, `disablenewfile`, `disableedit`,
  `disableupload`, `disablecompress`, `disabledecompress`, `disabletranscode`,
  `disableshutdown`
- **Allow something:** `enablewebdav`, `enableurldownload`,
  `enableshellcommand`, `allowsymlinktargetsoutsideroot`
- **Other:** `enableprivatefiles`, `restrictsymlinktargets` (wins over
  `allowsymlinktargetsoutsideroot`), `disablesshkeycheck` (rsync does not check
  the SSH host key), `noopen` (do not open a browser at start)

## Accepted but without effect

These belong to PaferaFileServer. The server reads them without an error and
ignores them: `alertrepeathours`, `backupstalealertdays`, `fswatch`,
`maxuploadrate`, `nearbyservers`, `passkeyorigin`, `semantic*`, `servertasks`,
`shareuploadquotabytes`, `trashminfreepercent`, `trustedproxies`, and the flags
`disablemdns`, `enableffmpegthumbnailer`, `enableopsalerts` and
`enablesemanticsearch`.

## External tools

The server looks for these programs on `PATH` at start.

| Program | For |
|---|---|
| `magick` (ImageMagick) | image thumbnails and conversion |
| `jpegtran` | lossless rotation of JPEG files |
| `ffmpeg` | audio and video conversion, video thumbnails |
| `ffmpegthumbnailer` | faster video thumbnails |
| `pdftoppm`, `pdfunite` (poppler) | PDF thumbnails, joining PDF files |
| `soffice` (LibreOffice) | previews and thumbnails of office documents |
| `zip`, `unzip` | making and extracting ZIP archives |
| `rsync` | synchronisation |
