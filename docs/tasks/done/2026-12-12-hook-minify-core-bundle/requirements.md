---
type: "Task"
title: "Hook Bundles: Minify and Share Common Code via core.js"
description: "Ship the hook as thin minified entry files plus one shared minified core.js instead of 11 self-contained readable bundles, and document what the shipped files are, why, and how to audit them."
---

# 2026-12-12: Hook Bundles: Minify and Share Common Code via core.js

**Status:** done
**Archived:** 2026-12-25
**Priority:** medium
**Type:** feature
**Module(s):** hook (build and packaging), installer, docs
**Owner:** denis.tsyplakov
**Created:** 2026-12-12
**Tracker:** GH-251 https://github.com/DataArt/artisyn-log-hub/issues/251

## Description

Raw idea (owner, 2026-12-12):

> Hook bundles: minify and share common code via core.js. Since hook 5.0.0 every directly started
> hook script is a self-contained, non-minified esbuild bundle (11 entries, ~4.5 MiB raw, each
> carries its own copy of the shared modules; tarball ~809 KiB vs ~377 KiB in 4.3.1). The
> git-tracked dogfooded copy under `.artisyn/marketplace/plugins/log-hub-hooks/scripts/` made the
> 5.0.0/5.1.0 release diff +54k/-25k lines of build output. The owner decided: minify the bundles
> and move the shared code into one `core.js` that thin entry files require, dropping the "readable
> shipped code / not minified" design rule (after adding WASM the hook is no longer plain auditable
> source anyway). Also update the docs to explain what the shipped files are and why, including how
> a user or security team can still audit the code (source maps / sources in the repo, licences).

Context:

- Today's build: `hook/scripts/build.js` (`ENTRY_FILES`, 11 entries, `format: cjs`,
  `target: node22`, not minified, linked source maps not shipped), described in
  `docs/knowledgebase/hook-system-overview.md` → "Build (hook `5.0.0`+)" and design rule
  "Readable shipped code".
- Sizes at 5.1.0: `send-logs-hook.js` ~890 KB, `post-turn-analysis-worker.js` ~316 KB,
  `lifecycle-hook.js` ~285 KB, `telemetry-hook.js` ~228 KB, … plus `wasm/` (~2.7 MB, unchanged by
  this task).
- esbuild has no code splitting for CJS output, so `core.js` needs its own shape (e.g. one bundle
  exporting the shared modules, entries built with those modules marked external and resolved to
  `./core.js`).
- PoC `docs/pocs/2026-12-12-2031-hook-compile-cache/` (`bench.js`, `trace-run.js`) already measures
  per-entry start-up and the `PostToolUse` path; reuse it for the before/after numbers.

## Functional Requirements

- **FR-1 Shared core.** The build emits **one** `core.js` with all the code shared by the entries
  (owner decision: no hot/cold split — the size difference is small), and each entry in
  `ENTRY_FILES` as a thin file that requires `./core.js` for it. The `hooks.json` commands, the
  entry file names and their folder depth stay unchanged.
- **FR-2 Minified output, source maps outside the install.** Entries and `core.js` are minified.
  Source maps are still produced in `hook/build/` (`sources` pointing at
  `hook/.claude/telemetry_tool/` and `packages/`, so scenario V8 coverage still maps onto the
  sources) but are **not** in the plugin tarball and not in the dogfooded copy.
- **FR-2a Source maps as a release asset.** Every GitHub Release carries the hook's source maps as
  one asset (e.g. `log-hub-hook-<hook version>-sourcemaps.zip`, built by `scripts/release-kit.js`
  or the release workflow from the same hook build, listed in `SHA256SUMS`, attested like the other
  assets). `docs/knowledgebase/release-pipeline.md` → "Install kit" lists it.
- **FR-2b How to get them.** `hook/README.md` (packed into the plugin tarball as the plugin's
  `README.md`, so it ships with every install and the dogfooded copy) has a short, prominent
  section near the top (e.g. "The scripts are minified — how to audit them") that says plainly, in
  this order: (1) the JavaScript in `scripts/` is minified, so it is hard to read as shipped — it is
  minified, not obfuscated or encrypted, and nothing is hidden: no extra logic, no network calls
  beyond those documented; (2) if that is a concern, or for a security review, the readable sources
  are in the public repository (link to the tag of this release) and they build to exactly these
  files (one build command); (3) the source maps that map every shipped line back to those sources
  are attached to that release; (4) the command to fetch them. It says, for this exact hook
  version, which release holds its source maps and gives **one command for Windows and one for
  Linux/macOS** that downloads and unpacks them next to the installed `scripts/` (e.g. `curl -L … -o
  maps.zip && tar -xf maps.zip` — `curl.exe` and `tar` ship with Windows 10+). The release / hook
  version in that text is filled in at build time, never hand-kept. The existing "Trust model"
  bullet that calls the scripts "readable (not minified)" is rewritten to match. The section states that the maps
  are only for audit and readable stack traces — the hook runs without them (offline-first: nothing
  needs the network to work).
- **FR-3 Require rule.** A shipped file may `require` Node built-ins and `./core.js` only; the build
  check (`foreignRequires`) enforces it.
- **FR-4 Lazy and heavy code stays lazy.** With one `core.js`, the modules in it are evaluated only
  when an entry first requires them (as esbuild's `__commonJS` wrappers already do today), so
  tree-sitter (WASM) and the other upload-only code (`js-yaml`, OKF snapshot, …) are never
  evaluated on the per-tool-call path (`lifecycle-hook.js`, `telemetry-hook.js`,
  `tool-wrap-powershell.js`). Parsing the bigger `core.js` is the accepted cost; FR-NFR start-up
  bound still applies.
- **FR-5 Receiver on core.js too.** `otel-receiver.js` and `otel-ensure-receiver.js` move onto
  `core.js` like every other entry (owner decision). The bootstrap copies `core.js` together with
  them into `~/.artisyn/otel/bin/` as one set (version-matched: written and swapped together, never
  a newer `core.js` next to an older receiver or the other way round), and the never-downgrade rule
  of `binUpgradeDecision` covers the set. A `bin/` left by 5.x (standalone receiver, no `core.js`)
  keeps working until the upgrade replaces it; a running receiver is not broken by the swap.
- **FR-6 Install and upgrade.** `npm run build:hooks-installer` packs `core.js`; an upgrade from 4.x
  or 5.x removes files the new tarball no longer has; `npm run refresh:dogfooded-hook` writes the
  new layout. `--self-check` of every entry and `--self-check-parsers` still pass after the build.
- **FR-7 Documentation — what and why.** Update so a reader understands what the shipped files are,
  why they are minified and split, and how to audit them:
  - `docs/knowledgebase/hook-system-overview.md` → "Build" and the design rules (replace "Readable
    shipped code" with the new rule and its reasoning: release-diff size, tarball size, start-up;
    the WASM precedent);
  - `hook/INSTALL_HOOK.md` → "Plugin package structure" (and `hook/HOW_HOOK_WORKS.md` /
    `hook/README.md` where they describe the shipped files);
  - `user-docs/third-party-components.md` (what ships now, licences);
  - `.claude/rules/hook.md` → "Bundled build";
  - `docs/knowledgebase/hook-api-versioning.md` behaviour history row for the new hook version;
  - `docs/knowledgebase/release-pipeline.md` → "Install kit" (the source-maps asset).
  The audit path is spelled out: the sources in the repository build to exactly the shipped files
  (reproducible build command), the source maps from the release (FR-2a / FR-2b, with a link to the
  release that holds them), and the licence files. User-facing docs keep working offline: the
  release link is an extra, the hook and its docs never need it.
- **FR-8 Version.** Hook version bump (MINOR; install procedure unchanged for users).

## Non-Functional Requirements

- Start-up of every entry (`--self-check`) and the real `lifecycle-hook.js` `PostToolUse` event is
  not slower than hook 5.1.0 (measured with the PoC scripts, Windows + Node 22 / 24 in Docker),
  numbers recorded in the task notes.
- Every current Node.js LTS line (22 / 24 / 26); CommonJS; fail-open; no run-time downloads; no
  native code.
- The dogfooded copy's diff on a later hook change should be small (the shared part changes in one
  file only).
- Licence notices of bundled third-party code still ship (`wasm/<pkg>.LICENSE`), since minifying
  drops legal comments.

## Acceptance Criteria

- [ ] FR-1: `hook/build/` holds `core.js` plus the 11 entries; every entry is a thin file and the
      shared modules appear once, in `core.js`.
- [ ] FR-2: every shipped `.js` is minified; `hook/build/*.map` exist and map back to the sources;
      the scenario coverage report still lists source files; no `.map` in the plugin tarball or the
      dogfooded copy.
- [ ] FR-2a: a release draft carries `log-hub-hook-<hook version>-sourcemaps.zip` with one map per
      shipped `.js` (entries and `core.js`), listed in `SHA256SUMS`; `release-pipeline.md` lists it.
- [ ] FR-2b: `hook/README.md` opens (before install details) with the "minified — how to audit"
      section in the four-point order of FR-2b: minified, not obfuscated, nothing hidden; sources
      in the repository at this release's tag, building to these exact files; source maps in the
      release; the download command. It names the release for its version and gives one
      Windows and one Linux/macOS command; both, run in an installed `scripts/` folder, leave the
      `.map` files next to the matching `.js` (checked once by hand on each OS and noted here); the
      version in the text comes from the build.
- [ ] FR-3: the build fails when an entry or `core.js` requires anything but Node built-ins and
      `./core.js`.
- [ ] FR-4: `trace-run.js PostToolUse` (or an equivalent check) shows that no WASM and no
      upload-only module is loaded on the per-tool-call path.
- [ ] FR-5: `~/.artisyn/otel/bin/` holds `otel-receiver.js`, `otel-ensure-receiver.js` and
      `core.js` of one version; a receiver started from there after a fresh bootstrap and after an
      upgrade from 5.1.0 (standalone receiver in `bin/`) runs and accepts OTEL; a downgrade attempt
      leaves the set untouched; covered by a step in an existing receiver / bootstrap scenario
      (`@S-HOOK-07` or the bootstrap scenario).
- [ ] FR-6: an upgrade 5.1.0 → new version leaves no stale file in the plugin's `scripts/`;
      `--self-check` of every entry passes; the tarball size is printed and is smaller than 5.1.0's.
- [ ] FR-7: the listed docs describe the new layout, the reason for minifying and the audit path;
      no doc still claims the shipped code is "not minified".
- [ ] FR-8: `version.json` bumped; installer version follows.
- [ ] NFR: start-up numbers before/after recorded; no entry slower than 5.1.0 beyond noise.

## Common sense considerations

- `core.js` holds every non-entry module (hook sources, `@loghub/*` packages, npm packages); an
  entry file holds only its own entry source's code.
- `user-state-bootstrap.js` is both an entry and a library (`lifecycle-hook.js`, `otel-register.js`
  require it): its module code lives in `core.js`, its thin entry only starts the CLI; any
  `require.main === module` check that moves into `core.js` is replaced by an explicit call from
  the entry.
- Every entry checks that `core.js` reports the same hook version and, on a mismatch (a
  half-written upgrade of `scripts/` or `bin/`), fails open: exit 0 and one `hook.log` line.
- `syncBin` writes `core.js` first, then the entries, then `version.json` last; `core.js` joins
  `BIN_FILES`, so a 5.x `bin/` without it reads as incomplete and is upgraded.
- The release tag in the packed `README.md` comes from the image build's `VERSION` build-arg (the
  hook tarball is built inside the image); a build without a release version (local, dogfooded)
  says "the Log Hub release that ships hook `<hook version>`" and links the releases page instead.
- Maps in the release asset carry repo-relative `sources` (`hook/.claude/telemetry_tool/…`,
  `packages/…`), so they resolve against a checkout of the tag; `hook/build/` maps keep absolute
  `sources` for coverage.
- The release `kit` job builds the hook from the release commit with the hook lockfile's esbuild;
  the build is deterministic, so its maps match the files in the image.
- Shipped `.js` files keep their `//# sourceMappingURL=` line, so maps unpacked next to them are
  picked up by `node --enable-source-maps` and debuggers; without the map Node ignores it.
- Tests: FR-2a — rows in `docs/algorithm-examples/` of the `release-assets` algorithm; FR-5 — a step
  in `@S-HOOK-07`; FR-6 (upgrade leaves no stale file) — a step in the upgrade flow of `@S-INST-01`; FR-3 is a build-time check, not a new test.

## Notes

<!-- Append timestamped notes here as work progresses -->

Decision log of the owner's answers to the scratch questions: `notes.md` (already reflected in FR-1, FR-2a/2b, FR-5).

2026-12-12 planning PoC [docs/pocs/2026-12-12-2218-hook-core-bundle/](../../../pocs/2026-12-12-2218-hook-core-bundle/README.md): the thin-entry + `core.js` shape works (FR-3/FR-4 hold, JS 2.4 MB → 0.59 MB, tarball −38 %), but loading `core.js` costs +6–8 ms per start unless the entry turns on Node's compile cache first; with it start-up is at the 5.1.0 level (`research/core-bundle-poc.md`).

2026-12-13 FR-2b hand check of the README download commands, against the real
`log-hub-hook-5.2.0-sourcemaps.zip` (`release-kit.js` `buildSourceMapsZip`) served from a loopback
HTTP server in place of the release URL, each run in a copy of the installed `scripts/` folder:
Windows 11 (PowerShell 5.1, `curl.exe` + bsdtar `tar`) — exit 0, 12 `.js` with 12 `.map` next to
them, `maps.zip` removed. Linux (Debian bookworm, GNU tar 1.34): the first wording
(`tar -xf maps.zip`) failed — GNU tar does not read zip — so the Linux / macOS command became
`curl -fLo maps.zip <url> && { unzip -oq maps.zip || tar -xf maps.zip; } && rm maps.zip`; re-run:
exit 0, 12 maps next to 12 `.js`, `maps.zip` removed, `node --enable-source-maps` loads `core.js`.
macOS ships both `unzip` and bsdtar, so either branch works there (not run on a Mac).
