---
type: "Research"
title: "Hook minify/core bundle — research findings 1"
description: "Codebase research for the hook minify + shared core.js plan: baseline sizes, build/packer/receiver patterns, open gaps."
---

# Research findings 1

I measured the current 5.1.0 build exactly with a full `node hook/scripts/build.js`. The other tarball and minified figures come from scratch scripts that reproduce the packing in memory; nothing in the repo changed apart from the gitignored `hook/build/`. Two premises in the requirements don't match the code: the plugin tarball has no `README.md` today, and the packer removes the `//# sourceMappingURL=` line (details under Open gaps).

## Requirements summary
Change the hook build in `hook/scripts/build.js` from 11 self-contained, readable esbuild CJS bundles to 11 thin minified entry files plus one shared minified `core.js` (FR-1, FR-2). Entry names, folder depth and `hooks.json` stay the same.
- **Source maps:** still written to `hook/build/` with absolute `sources`, so scenario V8 coverage keeps working. They stay out of the tarball and the dogfooded copy, and go into every GitHub Release as `log-hub-hook-<ver>-sourcemaps.zip` with repo-relative `sources`, listed in `SHA256SUMS` and attested (FR-2a).
- **Audit section:** `hook/README.md` gets a "minified — how to audit" section at the top, packed with the plugin. It names the release for this version (filled in at build time) and gives one download command for Windows and one for Linux/macOS (FR-2b).
- **Require rule:** a shipped file may require only Node built-ins and `./core.js`; the build checks this (FR-3).
- **Laziness:** WASM and upload-only code must never run on the per-tool-call path (FR-4).
- **Receiver:** `otel-receiver.js` and `otel-ensure-receiver.js` also move onto `core.js`. `core.js` joins the `~/.artisyn/otel/bin/` set, written first with `version.json` last, under the never-downgrade rule. A 5.x `bin/` without `core.js` counts as incomplete and gets upgraded (FR-5).
- **Install, docs, version:** upgrades remove stale files (FR-6), the listed docs are rewritten (FR-7), and the hook gets a MINOR bump (FR-8).
- **NFR:** start-up no slower than 5.1.0, checked with the PoC `bench.js` / `trace-run.js`.

## Wireframes
None referenced.

## Measured baseline (hook 5.1.0, built from the repo root)
**Entry bundles (bytes):**

| Entry | Bytes |
|---|---|
| lifecycle-hook | 285119 |
| otel-ensure-receiver | 5484 |
| otel-receiver | 139216 |
| post-turn-analysis-hook | 76433 |
| post-turn-analysis-worker | 315905 |
| prompt-upload-hook | 188835 |
| send-logs-hook | 892542 |
| telemetry-hook | 228300 |
| tool-wrap-powershell | 102852 |
| tool-wrap-tee | 18945 |
| user-state-bootstrap | 170392 |
| **Total** | **2424023** |

These were measured with `cwd=hook/`. Built from the repo root the shipped JS totals 2425583.

**Plugin tarball** (rebuilt in memory, same format as `packMarketplaceTarball`): 24 files, 5116098 bytes raw, **910641 bytes gzip**. The existing `server/src/public/static/hooks.tar.gz` is 910822 bytes. Both differ from the KB's "~809 KiB".

**Duplication (esbuild metafile):** 110 distinct inputs. Their unique `bytesInOutput` is 1186981, but they add up to 2392791 across the 11 entries. The entry sources' own code is 347126 bytes.

**Minified, current per-entry shape (no core.js yet):** 1153535 bytes in total (send-logs 412802, lifecycle 141723, worker 147246, …). Gzipping each file on its own and adding them up gives 393802.

**Reproducibility:** non-minified output differs depending on the working directory, because esbuild writes `// <cwd-relative path>` comments. That is why the dogfooded copy has `// hook/.claude/...` and a `cwd=hook/` build has `// .claude/...`. With `minify: true` the JS is byte-identical across working directories (checked). This backs the "builds to exactly these files" claim in FR-2b.

## Knowledgebase
- `docs/knowledgebase/hook-system-overview.md`
  - "Where the code lives" table, "Build (hook 5.0.0+)" (lines 90–124) and the design rule "Readable shipped code" (line 584).
  - The frontmatter `description` also says "readable shipped code" — update it too.
  - The "Payload" bullet holds the size and start-up claims, with a "within 20 %" bound.
- `docs/knowledgebase/hook-api-versioning.md`
  - Compatibility matrix rows `>= 5.0.0` / `>= 5.1.0` (lines 92–93).
  - "Hook-side behaviour history" rows `5.0.0` / `5.1.0` (lines 1203–1204). The new row follows the same format: new behaviour | what an older hook does.
- `docs/knowledgebase/release-pipeline.md` → "Install kit" (line 143): a table of asset | source. Add the source-maps zip there. `CHANGES.md` is the precedent for an asset that is not in `SHA256SUMS`; this one must be in it.
- `docs/knowledgebase/algorithms/release-assets.md` with rows `docs/algorithm-examples/release-assets.json`
  - Covers `kitFiles` and `sha256sums` (`release-kit.js`), `release-notes.js` (`parseSums`, `renderNotes`) and `virustotal-scan.js` (`scopeFor`).
  - Test: `scripts/__tests__/release-assets.algo.test.js`. FR-2a rows go here.
- `docs/knowledgebase/algorithms/hook-user-state-bootstrap.md` with rows `hook-user-state-bootstrap.json`: covers `binUpgradeDecision` (never downgrade; incomplete or missing version means copy). Add a row if `core.js` changes the meaning of "complete".
- `docs/knowledgebase/otel-receiver.md`
  - Line 83: the `bin/` file list.
  - Line 145: the `bin/` copy rule.
  - Lines 187, 439–445: only `otel-ensure-receiver.js` spawns the `bin/` copy, and the user-level SessionStart command is `node "<home>/.artisyn/otel/bin/otel-ensure-receiver.js"`.
- `docs/knowledgebase/technical-design-principles.md`: upgrade forward on rollout. This applies to replacing the `bin/` set and to stale plugin scripts.
- `docs/knowledgebase/repo-local-packages.md`: how `@loghub/*` resolves into the hook bundle through `packageAliases`.
- `docs/knowledgebase/hook-installation.md`: install, upgrade and the per-user OTEL state.
- `.claude/rules/hook.md` → "Bundled build": rule text to rewrite (FR-7).
- `docs/knowledgebase/test/index.md`: the three test kinds. Scenario steps go into `@S-HOOK-07` (`tests/scenarios/hook/s-hook-07.spec.ts`) and the upgrade flow of `@S-INST-01` (`tests/scenarios/installer/s-inst-01.spec.ts`, steps 13 and 8d).

## Existing patterns
**Build (`hook/scripts/build.js`)**
- `ENTRY_FILES`, plus `findEntryDrift` / `shebangSources`: an entry is a source with a `#!` line. A thin entry keeps this convention.
- `buildHook`: a single `esbuild.buildSync` with `metafile: true`, `sourcemap: 'linked'`, `sourcesContent: false`, `legalComments: 'none'`. A `core.js` build becomes a second build call or an esbuild plugin; there is no splitting for CJS.
- `foreignRequires(text)`: a regex over `require()` and `import()`. FR-3 means allowing `./core.js` here. Note that the regex treats any literal `require("x")` in minified text as a require.
- `absolutiseMapSources`: rewrites map `sources` to absolute paths, for coverage. The release maps need a repo-relative twin.
- `LICENSE_FILES` / `BUNDLED_JS_PACKAGES` → `wasm/<pkg>.LICENSE`: licence notices already travel as files, so minifying doesn't affect them.
- `checkBuild`: `--self-check` of every entry plus `send-logs-hook.js --self-check-parsers`.
- `copyBuild`: used by the scenario stand (`scripts/scenarios/build-stand.mjs:181`), the dev stand (`dev-stand.mjs:207`) and the corpus (`scripts/corpus/generate.mjs:401`). It copies everything, maps included.
- `buildModuleBundles`: the `npm test` bundle pass (`BUNDLE_PASS` in `hook/scripts/run-tests.js`) uses the same esbuild options. Decide whether it should minify too.

**Installer packing (`scripts/build-hooks-installer.js`)**
- `HOOK_JS_FILES = ENTRY_FILES`; `shippedBuildFiles()` lists exactly what is shipped. `core.js` has to be added there.
- `stripSourceMapComment()` is applied to every shipped `.js` today. This conflicts with the requirement to keep `//# sourceMappingURL=`.
- `scriptsStartedByPath()` parses `const BIN_FILES = [...]` and `findHookEntryProblems` requires every name in it to be an entry. Putting `core.js` into `BIN_FILES` makes the build fail unless this check learns about `core.js`.
- `packMarketplaceTarball()`: a deterministic ustar archive (mtime 0, gzip -9) that prints the tarball size.
- `ensureInstallerVersionTracksHook`: the installer version follows `version.json` automatically (FR-8).

**Refresh and upgrade cleanup**
- `scripts/refresh-dogfooded-hook.js`: writes the whole plugin tree from the tarball and removes stale files under `scripts/` only (`staleScripts`).
- Installer twin: `artisyn-hooks-installer/src/install.ts` `staleScriptFiles` / `removeStalePluginScripts` (lines 265–309).

**Receiver `bin/` (`hook/.claude/telemetry_tool/user-state-bootstrap.js`)**
- `BIN_FILES` (line 116; order matters, `version.json` last), `readBinState` (completeness check, line 720), `syncBin` (copies from `__dirname`, line 737), `binUpgradeDecision` (line 214).
- Installer twin: `RECEIVER_BIN_FILES` in `install.ts:1828`, used for the post-install check (1969) and for removal on uninstall (3137). It needs `core.js` too.

**Entry and library shape**
- `user-state-bootstrap.js` is required by `lifecycle-hook.js` (lazily, line 93) and by `otel-register.js`. Its CLI start is guarded by `require.main === module` (line 1108).
- `otel-receiver.js`, `otel-ensure-receiver.js`, `post-turn-analysis-worker.js` and `tool-wrap-powershell.js` use the same guard. No other entry is required by anything.
- Self-check: `hook-log.js` `exitIfSelfCheck`.
- Version: `getHookVersion()` reads `path.join(__dirname,'version.json')`. Inside `core.js`, `__dirname` is still the scripts folder because both files sit in one folder. That also holds for `hook-guards.js` `scriptInstallRoot(__dirname)`, `otel-register.js` `RECEIVER_SCRIPT`, `shell-parsers.js` `wasmPath` and `tool-wrap-shims.js` `TEE_SCRIPT`.
- Version-mismatch check: `otel-receiver.js:877` already reads its sibling `version.json`. That is the pattern for "core.js reports the same hook version".

**Laziness (FR-4)**
- Today: `shell-parsers` is required lazily inside functions (`okf-external.js:461`, `send-logs-hook.js:95`) and loads `web-tree-sitter` lazily (`shell-parsers.js:95`).
- `js-yaml` is required at the top of `skill-catalog.js`, which only `harness-snapshot.js` and `post-turn-analysis-worker.js` pull in.
- `okf-snapshot` / `okf-external` are top-level requires of `send-logs-hook.js` only.
- The per-tool-call entries (`lifecycle-hook`, `telemetry-hook`, `tool-wrap-powershell`) require none of these at the top.
- `core.js` therefore has to keep each module's evaluation tied to its first require, i.e. keep `__commonJS` / `__esm` wrappers per module, not one eager module.

**Self-check at install:** `install.ts` `verifyHookScriptsLoad` (line 2212) runs `--self-check` on each script that `hooks.json` lists.

**Release**
- `.github/workflows/release.yml`: the `kit` job (line 199) runs "Node built-ins only — no npm ci" on Node 26.
- `publish` attests the kit files by explicit path (lines 441–451) and uploads `kit/*` (lines 457–462).
- `release-kit.js` is pure where it matters (`kitFiles`, `sha256sums`) and uses `zipDir` from `scripts/zip-dir.js` for zips.

**Docker:** in the `Dockerfile` `hooks-build` stage (lines 17–29) the hook tarball is built with `npm ci --prefix hook --ignore-scripts`. `ARG VERSION` is declared only in a later stage (line 59), and the workflow passes `VERSION=` as a build-arg.

**Coverage:** `scripts/scenarios/stand.mjs` (`NODE_V8_COVERAGE`) and `coverage-compare.mjs` (`MEASURED_ROOTS` includes `hook/.claude/telemetry_tool/`, not `packages/`). Maps reach these through `copyBuild`. `tests/scenarios/helpers/hook-process.ts:58` falls back to `hook/build`.

**Build-script tests:** `scripts/__tests__/build-hooks-installer.test.js` asserts `stripSourceMapComment` (line 258), which will change. It runs in the `npm run test:scripts` fast set.

**PoC for the NFR numbers:** `docs/pocs/2026-12-12-2031-hook-compile-cache/` (`bench.js` copies `hook/build/` to `work/`; `trace-run.js` installs the user layout; Docker command for Node 22). Its result section holds the 5.1.0 baselines.

## Open gaps
1. **No `README.md` in the plugin tarball today.** FR-2b assumes `hook/README.md` "is packed as the plugin's README.md"; `packMarketplaceTarball` has no README entry and `refresh-dogfooded-hook` writes none. This has to be added. Also:
   - `hook/README.md` links to `./INSTALL_HOOK.md` and `./HOW_HOOK_WORKS.md`, which aren't in the plugin, so those links break offline unless they are packed too or the links are rewritten.
   - The version or release fill-in needs a placeholder mechanism in the packer. `applyPlaceholders` in `release-kit.js` is a model.
2. **Source-map comment.** The common-sense section wants shipped `.js` to keep `//# sourceMappingURL=`, but `stripSourceMapComment` removes it from every shipped file and its test asserts that. This is a decision to make, plus the matching change to the test.
3. **The `kit` job can't build the hook today.** It runs without `npm ci` and is set up for built-ins only. Building the maps there needs `npm ci --prefix hook --ignore-scripts` plus `packages/`; the alternative is extracting the maps from the Docker `hooks-build` stage. Determinism between the kit job and the image holds only for minified JS (verified identical across working directories). Map `sources` are absolute, so release maps need relativising.
4. **No `ARG VERSION` in the Docker `hooks-build` stage.** To put the release tag in the packed README, the arg has to be declared in that stage, which also affects the stage cache. Local and dogfooded builds need the fallback wording.
5. **No existing pattern for `core.js` with CJS output.** It needs an esbuild plugin or a two-pass build:
   - core exposes lazy per-module getters;
   - entries map every non-entry import to `require('./core.js')`;
   - `foreignRequires` gets an allowlist;
   - `__dirname` / `require.main` behaviour inside core has to be handled.
   `user-state-bootstrap` is the entry-plus-library case. The guard in `otel-receiver.js`, `otel-ensure-receiver.js`, `post-turn-analysis-worker.js` and `tool-wrap-powershell.js` has to keep working in the thin entry.
6. **`BIN_FILES` is checked by the packer.** `scriptsStartedByPath` turns every `BIN_FILES` name into "must be an entry", so `core.js` there breaks `assertHookEntriesComplete` without an exception. The installer twin `RECEIVER_BIN_FILES` needs the same update, and uninstall must also remove `bin/core.js`.
7. **Mixed versions in the shared `bin/`.** Older hooks (4.x/5.x) running `syncBin` in another repo copy their own standalone receiver and never write `core.js`. Never-downgrade means only an older-or-equal `bin/` is overwritten, but a 5.x `syncBin` meeting a `bin/` that already holds `core.js` leaves a stale `core.js` next to a standalone receiver. That's harmless because the standalone receiver doesn't require it. The plan should still state that.
8. **Release asset details not covered by any rule yet.** VirusTotal scope (`scopeFor`) and the `release-notes.js` per-file cell for the new zip, the explicit attest path list, and the asset naming are all open. They need new `release-assets.json` rows.
9. **Minified code and coverage.** V8 coverage of minified single-line files maps through `v8-to-istanbul`-style remapping. Whether the coverage report keeps listing source files with the same granularity is unverified.
10. **Size claims in the KB are out of date.** "~809 KiB" no longer matches the measured 910641-byte tarball, so update it whatever the new numbers turn out to be.
11. **Dogfooded copy line endings.** This checkout has `core.autocrlf=true` and no `.gitattributes` rule for `.artisyn/marketplace/**`, so the working copy differs from `hook/build/` byte for byte. Keep that in mind for any "dogfooded equals build" check.

Scratch measurement scripts (session scratchpad, not kept): `measure.js`, `tarsize.js`, `cwdcheck.js`.
