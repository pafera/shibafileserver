# Architecture

One process serves HTTP from a thread pool. There is no async runtime and no
database: the state is in JSON files in the configuration folder, and the
indexes are in memory, with a copy on disk.

## A request

1. `src/httpcore/server.shiba` accepts the connection, does the TLS handshake
   (`src/sys/tls.shiba`) and reads the request with limits on the size of the
   headers and on time.
2. `src/routes.shiba` finds the handler.
3. `src/auth/access.shiba` finds out who asks: a session cookie, a password or
   token in `X-Shiba-Password`, or nobody. The result is a *principal*: a
   level and a root folder.
4. `src/auth/policy.shiba` compares the principal with the row of the route:
   the level, whether a CSRF token is needed, and which flag turns the route on
   or off. A test checks that every route has a row.
5. The handler in `src/features/` turns each path of the request into a real
   path with `src/fsops/resolve.shiba`. That is the only place that decides
   whether a path is inside the root, and it also applies symbolic link rules,
   folder policies and the list of files that belong to the server.
6. The answer is a body, a file, or a stream. Long operations stream NDJSON
   lines with progress (`src/httpcore/ndjson.shiba`), or run as a background
   job (`src/jobs/`). `watch` sends server-sent events.

A release build uses `panic = "abort"`, so a panic ends the process.

## Folders in `src/`

| Path | Content |
|---|---|
| `main.shiba`, `cli.shiba`, `doctor.shiba`, `service.shiba`, `backup.shiba` | Start, arguments and subcommands |
| `config/` | Finding, reading and writing the configuration and state files |
| `httpcore/` | HTTP server and client, requests, answers, streams |
| `auth/` | Sessions, accounts, tokens, TOTP, rate limit, route policy |
| `features/` | One file per feature of the API |
| `fsops/` | Paths, names, trash, undo, uploads, folder policies |
| `index/` | Name index and content index for search |
| `media/` | File types, thumbnails, conversion, external tools |
| `compress/` | Reading and making archives |
| `jobs/`, `tasks.shiba` | Background jobs, the maintenance loop, scheduled tasks |
| `peers/`, `peerpins.shiba` | Finding other servers, sending, rsync, URL downloads |
| `webdav/` | WebDAV |
| `shell/` | Which commands may run |
| `openers/` | "Open with" on macOS and Linux |
| `sys/`, `util/`, `crypto/` | Operating system calls, encodings, hashes |
| `pfs/`, `bin/` | The `pfs` client |
| `js/`, `index.css`, `sw.js` | The browser side |

Three threads run beside the requests: the maintenance loop once a minute
(trash, thumbnails, abandoned uploads, scheduled tasks), and one each for the
name index and the content index. Webhooks and the update check have their own
threads.

## State files

Every write goes to a temporary file that is then renamed, so a crash leaves
the old or the new version. `src/config/paths.shiba` lists the files.

- A deleted file stays in its folder as `<name>.deleted`; a small file in the
  configuration folder records where it came from.
- An upload grows in `<name>.shiba-part` and gets its name when it is
  complete, so it can be resumed.
- The undo log keeps the last operations with what is needed to reverse them.

## The browser side

`src/js/` holds ES modules. `scripts/build-js.mjs` bundles them with esbuild
into two files, which `scripts/sync-assets.sh` completes with gzip copies in
`assets/`. The compiler puts `assets/` into the binary.

- `assets/index.js` is built from `main.js` and has everything that a file list
  needs.
- `assets/lazy.js` is built from `lazy/index.js` and loads at the first use of a
  dialog such as settings, duplicates or batch rename. It does not contain a
  second copy of the core: `pf.js` gives it the modules of `index.js` through
  `window.pf`.
- `assets/codemirror.min.js` loads when somebody opens the editor.

**Shared state.** An imported binding cannot be assigned, so variables that
several modules change are fields of the object in `state.js`. A variable that
one module uses stays in that module.

**Actions.** The page has a content security policy without `unsafe-inline`, so
there are no `onclick` attributes. Markup carries `data-action`, and
`00a_actions.js` calls the function registered under that name.

**Shared tables.** File types and error codes come from
`src/util/formats.shiba` and `src/util/error.shiba`. The build writes them to
`src/js/generated/`.

**Long lists.** Above a certain number of entries, the file list keeps only the
rows near the visible part in the page (`16_panes.js`). It measures one row
first, because the height depends on the view and the window. The file list has
the ARIA role `grid`; the film strip and similar views have their own roles.

**Text.** `00b_i18n.js` holds the translations. A text without a translation
shows in English.
