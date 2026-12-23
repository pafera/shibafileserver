# Contributing

Bug reports and pull requests are welcome. For a security problem, please write
to <me@pafera.com> instead of opening an issue.

## The code

`shibac primer` prints the rules of the language and how it differs from Rust.
[docs/architecture.md](docs/architecture.md) says where things are.

- Format with `shibac fmt`. `shiba.lint` lists the accepted warnings, each with
  its reason; a change adds no new one.
- A release build aborts on a panic, so a panic in a request stops the server
  for everybody. Never slice a string at a byte position that a client
  controls: check `is_char_boundary` first.
- Every route has a row in `src/auth/policy.shiba`. A test fails when the
  router and the table disagree.
- Scripts use the HTTP API, and servers keep their state files. Do not change
  names, codes and formats without a reason.

## Checks

```sh
scripts/ci.sh           # everything
scripts/ci.sh --fast    # without the frontend and litmus
```

It runs `shibac fmt --check`, `shibac check`, `shibac test`, the release build,
the conformance cases, the stop test, and the frontend checks if
`node_modules` exists. `SHIBAC` names another compiler.

## Conformance cases

`conformance/run.py` starts the release binary in a temporary folder, sends the
requests of each file in `conformance/cases/`, and compares the answers with
`conformance/expected/`. It needs Python 3 and nothing else. A case that needs a
tool such as ffmpeg is skipped when the tool is missing.

```sh
python3 conformance/run.py --only 'mutate/*'
python3 conformance/run.py --record --only 'mutate/rename.json'
```

`--record` writes the answers; read the diff before you commit it.
`scripts/make-fixtures.py` makes the
archive fixtures.

## Frontend

The sources are in `src/js/`, `src/index.css` and `src/sw.js`. The built files
in `assets/` are committed, so that the server builds without Node.

```sh
npm ci
npm run build:js
sh scripts/sync-assets.sh
bash scripts/check-bundle.sh
```

`npm run build:codemirror` rebuilds the editor library, and
`npm run verify:codemirror` proves that the committed file comes from the
versions in `package-lock.json`.

## Licence

Contributions are under GPL-3.0-or-later, like the project.
