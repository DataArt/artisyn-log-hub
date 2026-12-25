# Implementation plan — Hook Bundles: Minify and Share Common Code via core.js

## TL;DR

- **Build shape.** `hook/scripts/build.js` builds in two esbuild passes, which the planning PoC proved
  on the real sources.
  - Pass 1 builds the 11 entries. A small esbuild plugin turns every import an entry source makes
    into a stub: `require("./core.js").get("<repo-relative id>")`.
  - Pass 2 builds `core.js` from a generated table that maps each id to a lazy `require`. esbuild's
    per-module wrappers keep FR-4 lazy loading intact.
  - Everything is minified. Shipped JS drops from 2 425 583 B to about 591 KB, and the tarball
    shrinks by about 38 %.
  - Plugins need esbuild's async API, so `buildHook()` becomes async and its four callers `await` it.
  - Rejected: hand-maintained externals or a `core` index module. They would drift from the sources.
- **New mechanism: Node's compile cache.** Each thin entry calls
  `module.enableCompileCache(<home>/.artisyn/compile-cache)` before it loads `core.js`.
  - Without it, every hook start is 6–8 ms slower (Linux and Windows), because V8 pre-parses the
    417 KB `core.js`. That breaks the NFR.
  - With it, `require('./core.js')` takes about 2.5 ms instead of about 8 ms. On Linux (Node 22/24)
    every entry lands within −3…+2 ms of 5.1.0. On Windows `PostToolUse` stays within noise and most
    `--self-check` runs are +1.5–3 ms, but that run was noisy: `send-logs-hook.js` measured +10 ms
    and `telemetry-hook.js` +4.6 ms.
  - So Windows is not confirmed yet. Chunk 6's re-measurement on the final build is the gate. If an
    entry is still slower than 5.1.0 beyond noise there, implementation stops and the owner chooses:
    accept it, or reopen the hot/cold split.
  - The earlier compile-cache PoC rejected the cache for per-entry bundles. Here the shared file is
    what makes it pay off.
  - Rejected: a hot/cold `core` split (the owner ruled it out); a WASM `core.js` (slower, and it has
    no Node APIs — see PoC §6).
- **Version-matched set.** Every entry checks that `core.js` reports its own hook version. If
  `core.js` is missing or its version differs, the entry fails open.
  - `tool-wrap-tee.js` sits inside the user's pipe, so its fail-open mode is a plain stdin → stdout
    pass-through, not "exit 0".
  - `~/.artisyn/otel/bin/` gets `core.js` as the first file in `BIN_FILES`. A 5.x `bin/` without
    it counts as incomplete and gets upgraded.
- **Plugin tarball.**
  - Adds `scripts/core.js`.
  - Adds `README.md` with a build-filled "minified — how to audit" section. `INSTALL_HOOK.md` and
    `HOW_HOOK_WORKS.md` ship next to it, so the README's links work offline. They add 57 299 B gzip,
    and the tarball still shrinks by about 31 %. Rejected alternative: rewriting those links to
    GitHub, which breaks offline-first.
  - Shipped `.js` files keep their `//# sourceMappingURL=` line. No `.map` files ship.
- **New release asset.** `log-hub-hook-<hook version>-sourcemaps.zip` is built in the release `kit`
  job. The job now runs `npm ci --prefix hook --ignore-scripts` and the hook build, which is
  deterministic (minified output is byte-identical whatever the working directory). The maps carry
  repo-relative `sources`. The asset is listed in `SHA256SUMS` and attested.
- **External surface, in one line.**
  - New: the files `core.js` and `README.md` (plus the two linked docs) in the plugin.
  - New: `core.js` in the receiver `bin/` set.
  - New: a per-user Node compile-cache folder.
  - New: the source-maps release asset.
  - New: build input `LOGHUB_RELEASE_VERSION`, from the Docker `VERSION` arg.
  - Unchanged: `hooks.json`, entry names, the server API and config keys. Older hooks and installers
    keep working (see External surface).
- **Version.** MINOR bump (5.1.0 → 5.2.0, or the next free MINOR at merge). The installer version
  follows automatically.

## Reference

- Requirements: [requirements.md](requirements.md)
- PoC: [docs/pocs/2026-12-12-2218-hook-core-bundle/](../../../pocs/2026-12-12-2218-hook-core-bundle/README.md)
  (shape, numbers, scripts); conclusions in `research/core-bundle-poc.md`.

## Architecture decisions

**Build shape**
- `core.js` holds every module that any entry source imports, plus what those modules pull in. An
  entry file holds only its own source and the stubs. The build fails if any input appears in more
  than one output (metafile check, as in the PoC).
- Stub ids are repo-relative POSIX paths (`hook/.claude/telemetry_tool/x.js`, `packages/...`,
  `hook/node_modules/...`). They are readable and deterministic. Entries and `core.js` always ship
  together, so the ids are not a public contract.
- `core.js`'s generated entry is named so that its source lives outside the measured coverage roots.
  Otherwise a phantom `core-entry.js` shows up in the coverage report.
- Library entries are detected by the build: an entry source that another module requires (today only
  `user-state-bootstrap.js`).
  - The source exports its CLI start as `main()` and keeps `if (require.main === module) main();` for
    unbundled use.
  - The build generates the thin entry, which calls `core.get(<id>).main()`.
  - The build fails if a library entry has no `main` export.

**Thin entry and fail-open**
- Every thin entry starts, after its `"use strict"` directive, with a prologue:
  1. turn on the compile cache (try/catch);
  2. `require('./core.js')` (try/catch);
  3. compare `core.v` with the hook version baked into the entry at build time.
- If `core.js` is missing, nothing is logged, because `core.js` holds the logger.
- If the version does not match, the entry writes one best-effort `hook.log` line through
  `core.get(<hook-log id>)` inside try/catch.
- Either way the entry then fails open. For `tool-wrap-tee.js` that means piping stdin to stdout
  unchanged and exiting 0. For every other entry it means exit 0 with no output.
- Compile-cache folder: `<os.homedir()>/.artisyn/compile-cache`.
  - It is per user, not the shared `os.tmpdir()` default, so another user on a multi-user Linux box
    cannot plant a code cache.
  - Node keys the cache by file content and Node version and ignores stale entries.
  - `NODE_DISABLE_COMPILE_CACHE` and a user-set `NODE_COMPILE_CACHE` keep Node's own meaning.
  - A folder that cannot be written disables the cache silently.

**Build plumbing**
- `buildModuleBundles` (the `npm test` bundle pass) keeps one self-contained file per module but uses
  the same esbuild options as the shipped build, including `minify`. The rows then check minified
  code.
- `foreignRequires` takes an allowlist containing `./core.js` (FR-3). The packer's entry/`BIN_FILES`
  consistency check (`scriptsStartedByPath` / `findHookEntryProblems`) treats `core.js` as a shipped
  non-entry file, not a missing entry.
- Map `sources` stay absolute in `hook/build/`, for coverage. The release zip rewrites them to
  repo-relative paths with a twin of `absolutiseMapSources`.

**Receiver `bin/` and upgrades**
- `syncBin` writes `core.js` first, then the entries, then `version.json` last. `readBinState`
  reports a set without `core.js` as incomplete. `binUpgradeDecision` (never downgrade) is unchanged.
- A running receiver survives the swap, because `core.js` is read into memory at its start.
- A 5.x `syncBin` that never downgrades can leave an extra `bin/core.js` next to an older standalone
  receiver. That is harmless, because the older receiver never requires it.
- Upgrade cleanup reuses the existing stale-file removal: `refresh-dogfooded-hook.js` `staleScripts`
  and the installer's `staleScriptFiles` / `removeStalePluginScripts`. `core.js` is in the tarball,
  so it is never stale.

**README fill-in**
- `hook/README.md` carries the audit section with placeholder tokens. The packer fills them, in the
  manner of `release-kit.js` `applyPlaceholders`:
  - with the hook version;
  - with the release tag, when `LOGHUB_RELEASE_VERSION` holds a real version (tag derived the same way
    the release workflow names its tag);
  - otherwise with the requirements' fallback wording ("the Log Hub release that ships hook `<v>`",
    linking the releases page).
- The release zip name and the README download commands share one name builder,
  `sourceMapsZipName(hookVersion)`. It lives in a tiny dependency-free module,
  `scripts/hook-release-names.js`, which both `build-hooks-installer.js` and `release-kit.js`
  import. The packer therefore never loads `release-kit.js`, and the Dockerfile `hooks-build` stage
  copies only that one extra file.
- `release-kit.js` loads the hook build (esbuild from `hook/node_modules`) only inside the function
  that builds the source-maps zip. The other scripts that load it for its helpers
  (`local-release-bundle.js`, `local-loghub.js`) do not start needing the hook's dependencies.

## External surface

**API** — None. The server serves the tarball as before. No route, payload or ingest format changes.

**DB** — None.

**Other**

- **Plugin package layout** (`.artisyn/marketplace/plugins/log-hub-hooks/`, the tarball the
  installer and `refresh:dogfooded-hook` write):
  - **What changes:**
    - `scripts/core.js` is added.
    - The 11 entries keep their names and folder depth, but are now minified thin files that require
      `./core.js`.
    - `README.md`, `INSTALL_HOOK.md` and `HOW_HOOK_WORKS.md` are added at the plugin root.
    - Shipped `.js` files keep their `//# sourceMappingURL=<name>.js.map` line.
    - `hooks.json`, `plugin.json`, `wasm/`, `version.json` and `package.json` are unchanged.
  - **Backward compatibility:**
    - An older installer (4.x/5.x) installing the new tarball extracts every file, `core.js`
      included, and runs `--self-check` of the `hooks.json` scripts, which passes.
    - Its stale-file removal keeps `core.js`, because `core.js` is in the archive.
    - An older installer's uninstall leaves `~/.artisyn/otel/bin/core.js` behind. That is harmless.
    - Upgrading 4.x/5.x → new removes nothing extra, because the old entry names still exist.
- **Receiver state** `~/.artisyn/otel/bin/`:
  - **What changes:**
    - The set becomes `core.js`, then `otel-receiver.js` and `otel-ensure-receiver.js`, then
      `version.json`, in that write order.
    - Completeness requires `core.js`.
    - The user-level SessionStart command `node "<home>/.artisyn/otel/bin/otel-ensure-receiver.js"`
      is unchanged.
    - The installer's `RECEIVER_BIN_FILES` (post-install check, uninstall removal) adds `core.js`.
  - **Backward compatibility:**
    - A 5.x `bin/` keeps running until the never-downgrade upgrade replaces it as a set.
    - An older hook never overwrites a newer set.
- **Per-user compile cache** `~/.artisyn/compile-cache/` (new, written by Node):
  - Only cache data, about 0.2–0.3 MB per Node version and hook build. Removing it is always safe.
  - Offline. Fail-open if it cannot be written.
  - The installer's uninstall removes it together with `bin/`.
- **Release assets** (GitHub Release, `release.yml` `kit` / `publish`):
  - New `log-hub-hook-<hook version>-sourcemaps.zip`. It holds one `.js.map` per shipped `.js`
    (11 entries plus `core.js`) at the zip root, so it unpacks next to `scripts/`. The maps have
    repo-relative `sources`.
  - It has a line in `SHA256SUMS`, is attested with the kit files, and gets a per-file cell in
    the release notes.
  - Its VirusTotal scope follows the new `release-assets.json` rows: excluded, because it holds only
    JSON source maps with no executable content.
  - The `kit` job gains `npm ci --prefix hook --ignore-scripts`. It is no longer "built-ins only".
  - Backward compatibility: purely additive.
- **Build inputs:**
  - `scripts/build-hooks-installer.js` reads `LOGHUB_RELEASE_VERSION` (optional; empty or `unknown`
    selects the fallback wording).
  - The Dockerfile `hooks-build` stage declares `ARG VERSION`, passes it as
    `LOGHUB_RELEASE_VERSION`, and also copies `scripts/hook-release-names.js`.
  - `buildHook()` returns a Promise. It is an internal API used by `build-hooks-installer.js`,
    `scripts/corpus/generate.mjs`, `scripts/tool-wrap-check/create-check-project.mjs` and
    `build.js` `main`.
  - Not user-facing.
- **Docs** (FR-7):
  - `hook-system-overview.md`: the "Build" section, the design rule that replaces "Readable shipped
    code" (also in the front-matter description), and the payload/size claims.
  - `hook/INSTALL_HOOK.md`: "Plugin package structure" and the compile-cache folder.
  - `hook/HOW_HOOK_WORKS.md`.
  - `hook/README.md`: the audit section and the rewritten "Trust model" bullet.
  - `user-docs/third-party-components.md`.
  - `.claude/rules/hook.md` "Bundled build".
  - `hook-api-versioning.md`: a matrix row and a behaviour-history row for the new version.
  - `release-pipeline.md` "Install kit".
  - `otel-receiver.md`: the `bin/` set.

## Test coverage plan

- **Algorithm — `release-assets`.** New rows in `docs/algorithm-examples/release-assets.json`:
  - the sourcemaps zip appears in the kit file list and in `sha256sums`;
  - the zip name built from the hook version;
  - its release-notes cell;
  - its VirusTotal scope (excluded).
  `scripts/__tests__/release-assets.algo.test.js` picks the rows up. The doc
  `docs/knowledgebase/algorithms/release-assets.md` gets the rule.
- **Algorithm — `hook-user-state-bootstrap`.** New rows in
  `docs/algorithm-examples/hook-user-state-bootstrap.json`:
  - a same-version `bin/` without `core.js` → incomplete → copy;
  - a newer complete set with `core.js` → keep (no downgrade).
- **Build-script test.** The existing assertion on `stripSourceMapComment` in
  `scripts/__tests__/build-hooks-installer.test.js` is updated to the new behaviour (the comment
  kept). This replaces the assertion; no new test is added.
- **Scenario — `@S-HOOK-07`** (`tests/scenarios/hook/s-hook-07.spec.ts`). One step:
  - `bin/` holds `core.js` plus both receiver files of one version after a fresh bootstrap;
  - after an upgrade from a 5.1.0-shaped standalone `bin/`, the receiver starts and accepts OTEL;
  - a downgrade attempt leaves the set untouched.
- **Scenario — `@S-INST-01`** (`tests/scenarios/installer/s-inst-01.spec.ts`, upgrade flow). One step:
  after 5.1.0 → new, `scripts/` holds exactly the tarball's files (no stale file, `core.js` present,
  no `.map`), every entry passes `--self-check`, and `README.md` is present with the filled hook
  version.
- **Scenario — `@S-INST-01`**, same flow. Two more steps:
  - Fail-open. With `scripts/core.js` removed, and then replaced by a copy reporting another version,
    output piped through `tool-wrap-tee.js` comes out byte-identical and the tee exits 0. A hook
    entry fed a `PostToolUse` payload exits 0 with no output. The mismatch case writes one
    `hook.log` line.
  - Uninstall removes `~/.artisyn/compile-cache/` together with `bin/`.
- **Not a test, verified by hand:**
  - FR-3 is a build-time failure.
  - The NFR numbers and the FR-4 trace come from re-running the PoC scripts against the final build.
  - Coverage granularity is checked by comparing a scenario coverage run with
    `scripts/scenarios/coverage-compare.mjs`.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Hook build: thin entries + core.js | 6 | First; everything else consumes its output |
| 2 | Receiver bin set with core.js | 3 | Hook source + installer twin; needs chunk 1's core.js |
| 3 | Packing, README fill-in, dogfood, Docker | 6 | Needs chunks 1–2 |
| 4 | Source maps release asset | 4 | Needs chunk 1's maps and chunk 3's `hook-release-names.js` |
| 5 | Docs and version | 4 | After the behaviour is final |
| 6 | Scenario steps and final verification | 5 | Last |

### Chunk 1 — Hook build: thin entries + core.js
`hook/build/` holds one minified `core.js` plus 11 minified thin entries that pass every self-check.
Where: `hook/scripts/build.js` and its callers (`scripts/build-hooks-installer.js`,
`scripts/corpus/generate.mjs`, `scripts/tool-wrap-check/create-check-project.mjs`), `hook/scripts/run-tests.js`,
`user-state-bootstrap.js` (its `main()` export), `hook/.claude/telemetry_tool/version.json`
- [ ] `hook/build/` holds `core.js` plus the 11 `ENTRY_FILES`, all minified. Every entry contains only
      its own source plus core stubs. The build fails if any input lands in two outputs. Maps in
      `hook/build/` keep absolute `sources`, and `core.js`'s generated entry is not reported as a
      hook source.
- [ ] Library entries (today `user-state-bootstrap.js`) are detected, start through their exported
      `main()` from a generated thin entry, and the build fails when `main` is missing. All this is
      per Architecture decisions.
- [ ] Every thin entry has the prologue from Architecture decisions: compile cache in
      `~/.artisyn/compile-cache`, the `core.js` version check, and fail-open (pass-through for
      `tool-wrap-tee.js`). Entries keep strict mode.
- [ ] `foreignRequires` allows only built-ins and `./core.js`. A shipped file requiring anything else
      fails the build (FR-3).
- [ ] The packer's entry/`BIN_FILES` consistency check accepts `core.js` as a shipped non-entry file,
      so `npm run build:hooks-installer` keeps passing after this chunk.
- [ ] `buildHook()` is async and every caller awaits it. `buildModuleBundles` uses the shipped esbuild
      options, including `minify`. `version.json` has the MINOR bump. `npm test` in `hook/` and
      `node hook/scripts/build.js` (`--self-check` of every entry, `--self-check-parsers`) pass.

### Chunk 2 — Receiver bin set with core.js
`~/.artisyn/otel/bin/` is one version-matched set that includes `core.js`.
Where: `hook/.claude/telemetry_tool/user-state-bootstrap.js` (`BIN_FILES`, `readBinState`, `syncBin`),
`artisyn-hooks-installer/src/install.ts` (`RECEIVER_BIN_FILES`), algorithm rows
`docs/algorithm-examples/hook-user-state-bootstrap.json` and doc `hook-user-state-bootstrap.md`
- [ ] `BIN_FILES` starts with `core.js` and ends with `version.json`. `syncBin` writes in that order,
      and `readBinState` reports a set without `core.js` as incomplete.
- [ ] The never-downgrade decision is unchanged. The new algorithm rows (per Test coverage plan) pass
      in the hook algorithm tests.
- [ ] The installer's post-install receiver check and uninstall cover `bin/core.js`, and uninstall
      also removes `~/.artisyn/compile-cache/`.

### Chunk 3 — Packing, README fill-in, dogfood, Docker
The plugin tarball and the dogfooded copy carry the new layout and the version-specific audit README.
Where: `scripts/build-hooks-installer.js`, new `scripts/hook-release-names.js` (`sourceMapsZipName`),
`scripts/refresh-dogfooded-hook.js`, `hook/README.md`
(placeholders and audit section), `Dockerfile` (`hooks-build` stage),
`scripts/__tests__/build-hooks-installer.test.js`
- [ ] The tarball holds `scripts/core.js` and no `.map`. Shipped `.js` files keep their
      `//# sourceMappingURL=` line, and the existing build-script test is updated to that behaviour.
- [ ] The tarball holds `README.md`, `INSTALL_HOOK.md` and `HOW_HOOK_WORKS.md` at the plugin root. The
      README's audit section is filled with the hook version and either the release tag (from
      `LOGHUB_RELEASE_VERSION`) or the fallback wording. The download file name comes from
      `sourceMapsZipName`.
- [ ] The README audit section follows FR-2b's four-point order, sits before the install details, and
      gives one Windows and one Linux/macOS command. The "Trust model" bullet no longer says "not
      minified".
- [ ] The `Dockerfile` `hooks-build` stage passes `VERSION` as `LOGHUB_RELEASE_VERSION` and copies
      `scripts/hook-release-names.js`. The image builds, and a local build without the variable
      produces the fallback text.
- [ ] `npm run build:hooks-installer` prints a tarball size below 5.1.0's 910 822 B. `npm run
      refresh:dogfooded-hook` writes the new layout (`core.js`, README and docs) and leaves no stale
      file under `scripts/`.
- [ ] `npm run test:scripts` passes.

### Chunk 4 — Source maps release asset
Every GitHub Release carries the hook's source maps as one checksummed, attested zip.
Where: `scripts/release-kit.js` (the zip build, which loads the hook build lazily; the kit file list),
`scripts/release-notes.js`, `scripts/virustotal-scan.js` (`scopeFor`), `.github/workflows/release.yml`
(`kit` and `publish`), `docs/algorithm-examples/release-assets.json`, `docs/knowledgebase/algorithms/release-assets.md`
- [ ] `release-kit.js` builds `log-hub-hook-<hook version>-sourcemaps.zip` from a fresh hook build.
      It holds one map per shipped `.js`, `core.js` included, at the zip root, with repo-relative
      `sources`. The zip is listed in `SHA256SUMS`.
- [ ] The `kit` job installs the hook's locked dependencies and builds the zip. `publish` attests and
      uploads it with the other kit files.
- [ ] The release notes show its per-file cell, and the VirusTotal scope matches the rows.
- [ ] The new `release-assets.json` rows (per Test coverage plan) pass in `npm run test:scripts`.

### Chunk 5 — Docs and version
The docs explain what ships, why it is minified and split, and how to audit it.
Where: the docs listed under External surface → Docs
- [ ] `hook-system-overview.md` describes the thin-entry + `core.js` build, the compile cache and the
      new design rule (release-diff size, tarball size, start-up, the WASM precedent), with the
      measured sizes. No doc still claims the shipped code is "not minified" (repo-wide grep).
- [ ] `hook/INSTALL_HOOK.md`, `hook/HOW_HOOK_WORKS.md`, `user-docs/third-party-components.md`,
      `.claude/rules/hook.md` and `otel-receiver.md` describe the new layout, the `bin/` set and the
      compile-cache folder.
- [ ] `hook-api-versioning.md` has the new version's matrix row and behaviour-history row ("new
      behaviour | what an older hook does").
- [ ] `release-pipeline.md` "Install kit" lists the source-maps zip. The audit path (sources at the
      tag build to these files, maps from the release, licence files) is spelled out, and the
      offline-first note is kept.

### Chunk 6 — Scenario steps and final verification
The behaviour is covered by scenario steps, and the NFR and FR-4 evidence is recorded.
Where: `tests/scenarios/hook/s-hook-07.spec.ts`, `tests/scenarios/installer/s-inst-01.spec.ts`, task
`notes.md`
- [ ] The `@S-HOOK-07` step covers the `bin/` set per Test coverage plan, and it passes.
- [ ] The `@S-INST-01` steps cover, per Test coverage plan, the stale-free `scripts/`, the
      self-checks and the filled README, the fail-open behaviour (tee pass-through included) and the
      compile-cache removal on uninstall. They pass.
- [ ] The PoC's `measure.js` re-run against the final build: start-up within noise of 5.1.0 on
      Windows and Linux Node 22/24 (container-local filesystem). The FR-4 trace shows no WASM or
      upload-only module on the per-tool-call events. Both results are recorded in `notes.md`. An
      entry still slower beyond noise stops the work for the owner's decision (TL;DR).
- [ ] A scenario coverage run compared with `coverage-compare.mjs` still lists the hook source files,
      with no drop against the previous baseline beyond noise.
- [ ] The README download commands, run by hand in an installed `scripts/` folder on Windows and on
      Linux/macOS, leave each `.map` next to its `.js`. The result is noted in `requirements.md`.
