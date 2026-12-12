---
paths:
  - "hook/**"
---

# After every code change

Run lint and fix any issues before finishing:

```sh
npm run lint:fix
npm run lint
```

If `npm run lint` still reports errors after auto-fix, resolve them manually before considering the task done.

# Changes in Claude Code config

All changes in Claude Code config you make MUST be scoped to this project only.
No global changes allowed.

# When hook code changes

If any file under `hook/.claude/telemetry_tool/` is added, removed, or modified:

1. Run the `update-install-instructions` skill to keep `INSTALL_HOOK.md` in sync with the code.


# Log separation 

Hook writes artisyn logs. Only purpose of these logs is to provide info
that is mission in AI Agent (claude logs). 

Never augment claude logs, always upload them as is — with one owner-approved exception (hook 4.2.0+):
base64 binary payloads (images, PDFs) in a `claude` / `claude-subagent` transcript are replaced with
a stub (`data`/`base64` emptied, `bytes` and PNG/JPEG `width`/`height` appended) by `binary-stub.js`
before upload. Every record is kept, an unparsable line goes out unchanged, the local file is never
modified. Rule: `docs/knowledgebase/algorithms/transcript-binary-stub.md`. Nothing else may be changed.

# Version bump

Each time you make changes in the hook code, bump the version in:

```
hook/.claude/telemetry_tool/version.json
```

This is the single source of truth for the version — there is no top-level `.claude/telemetry_tool/`
mirror (that predates the plugin/marketplace packaging and no longer exists).

Then run the canonical build step, which reads that file and propagates the version everywhere else
it needs to go (`artisyn-hooks-installer/package.json`, and the gitignored installer tarballs under
`server/src/public/static/`):

```sh
npm run build:hooks-installer
```

# Bundled build (hook 5.0.0+)

The hook ships as esbuild bundles, not as source files. Edit only the sources in
`hook/.claude/telemetry_tool/` (and the repo-local `packages/` they import as `@loghub/*`); never
edit `hook/build/` or the dogfooded copy.

- `hook/scripts/build.js` (`npm run build` in `hook/`; needs `npm install` in `hook/` once) builds,
  **minified** (since hook 5.2.0), into the gitignored `hook/build/`: one **thin** CommonJS file per
  script Node starts directly (`ENTRY_FILES`: the `hooks.json` commands, the scripts the hooks spawn
  by path, the `~/.artisyn/otel/bin/` receiver files, the installer's bootstrap CLI — each source
  starts with `#!/usr/bin/env node`) holding only that script's own source, plus **one `core.js`**
  with every module the entries import (each module evaluated lazily, on first `get(<id>)`), `wasm/`
  (the tree-sitter grammars), `version.json` and `package.json`, with source maps. It then runs
  `--self-check` of every entry and `send-logs-hook.js --self-check-parsers`.
- Every thin entry starts with a generated prologue: turn on Node's compile cache in
  `~/.artisyn/compile-cache/` (per user; `NODE_DISABLE_COMPILE_CACHE` / `NODE_COMPILE_CACHE` keep
  Node's meaning), `require('./core.js')`, check that `core.js` reports the entry's own hook version.
  Missing or mismatched `core.js` → fail open (exit 0, no output; `tool-wrap-tee.js` pipes stdin to
  stdout unchanged); under `--self-check*` it is reported on stderr with exit 1 instead, so the
  installer's post-install check names it. A shipped file may `require` Node built-ins and `./core.js` only (build check).
- An entry source that another module also requires (today `user-state-bootstrap.js`) must export
  its CLI start as `main()` (and keep `if (require.main === module) main();`); the build fails
  otherwise.
- A new module that is only `require`d needs nothing: it goes into `core.js`. A new script that is
  started by path (spawned, copied, run by `hooks.json`) must get a `#!/usr/bin/env node` line and an
  entry in `ENTRY_FILES`, or the build fails (`build-hooks-installer.js` checks `hooks.json` and every
  `__dirname, '<x>.js'` / `*_SCRIPT` / `BIN_FILES` reference against the entries; `core.js` is a
  shipped non-entry file). The receiver `bin/` set is `core.js`, `otel-receiver.js`,
  `otel-ensure-receiver.js`, `version.json` (`BIN_FILES`, copied and upgraded as one set).
- `npm run build:hooks-installer` runs the hook build, packs `hook/build/` (without the `.map`
  files; the `//# sourceMappingURL=` lines stay) plus `hook/README.md` (audit section filled with the
  hook version / release tag), `INSTALL_HOOK.md` and `HOW_HOOK_WORKS.md` into the plugin tarball and
  prints the tarball size. The maps ship only as the release asset
  `log-hub-hook-<hook version>-sourcemaps.zip`. `npm test` in `hook/` also builds first, and
  then runs the algorithm tests of the modules that consume `@loghub/*` packages a second time,
  unchanged, against esbuild bundles of those modules (`BUNDLE_PASS` in `scripts/run-tests.js`,
  redirected by `scripts/bundle-resolve.js`), so the rows check the shipped code.
- Tree-sitter (WASM) loads only in the upload path, lazily, through `shell-parsers.js`.
- A new third-party runtime dependency ends up in the shipped bundle: list it with its licence in
  `user-docs/third-party-components.md` and decide it with the owner first.

# Config keys

A new `log-hub.json` key is normalised in `env-context.js` (defaults table at the top, invalid value
→ default) and documented in `hook/INSTALL_HOOK.md`'s config table and
`docs/knowledgebase/hook-installation.md`; an older hook must keep working with it present. Example:
`okf.external` (hook 5.0.0+, boolean, default `true`) — `false` turns off the detection of OKF
knowledge bases outside the session repository (`okf-external.js`, `okf-external-snapshot` lines).

This repo also dogfoods its own installer: `.artisyn/marketplace/plugins/log-hub-hooks/` is this
project's own locally-*installed* copy of the plugin (what `.claude/settings.json`'s
`enabledPlugins`/`extraKnownMarketplaces` actually loads), git-tracked (a fresh clone must run its
own hooks), a build output of the step above. After changing hook code, refresh it so this repo picks
up the change without a full reinstall — never copy files into it by hand:

```sh
npm run build:hooks-installer
npm run refresh:dogfooded-hook
```

The refresh script writes the plugin tree of the packed tarball (thin entries, `core.js`, `wasm/`,
`version.json`, `plugin.json`, `hooks.json`, `README.md`, `INSTALL_HOOK.md`, `HOW_HOOK_WORKS.md`) and removes the files under its `scripts/` the tarball no longer has.

Use semantic versioning (`MAJOR.MINOR.PATCH`):
- `PATCH` — bug fixes, config tweaks, doc-only changes
- `MINOR` — new features or new telemetry events (backwards-compatible)
- `MAJOR` — breaking changes to the event schema or install procedure
