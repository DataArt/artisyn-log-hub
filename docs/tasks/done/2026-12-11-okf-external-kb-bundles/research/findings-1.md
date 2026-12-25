---
type: "Research"
title: "Plan research findings #1 — OKF external KB bundles"
description: "Verbatim research-subagent report gathered for the implementation plan (2026-12-12)."
---

**Requirements summary**
The OKF tabs should also count knowledge bases that live outside the session's repository. At upload time, `send-logs-hook.js` runs the server's own OKF access extraction over the `tool_use` inputs of every transcript in the session tree. It finds each `.md` access, or folder access, outside the project root. The project root is both the git root and the worktree root. From that path it walks up, at most 8 levels, and stops at the file's git root, the home folder or a drive root. The outermost OKF `index.md` it finds becomes an **external root**. The root is snapshotted with the existing rules: its own repo's `check-ignore` (fail closed), its own section in the hash cache, and per-bundle caps. It goes out as new additive line types `okf-external-snapshot` / `okf-external-snapshot-ref`, or as a stub line with `omitted`. The key is the normalised absolute root path, which is also the label and the `ext:<key>/` access prefix. Other limits and protocol pieces:
- 10 bundles per session, a 10 MB per-upload body budget, and a separate known-ids list.
- An `unknownOkfExternalSnapshotIds` response field. A server that does not send it is treated as an old server, with a once-a-day re-check.
- `okf.external: false` turns the feature off.

On the server: a new table of external snapshots plus a per-root binding table, both grow-only. The latest snapshot wins per key, and only a new key triggers a rebuild of the access rows. Line validation, and extraction fallback to the external roots. Counting, the facts route and task context treat external bundles exactly like in-repo ones. The repo-tab reference is the newest `startTime` per key, and the team view fails closed. The client gets "external · <path>" chips, and the KB folder select gets an External group. A prerequisite is that the hook becomes a bundled build: esbuild or Vite, CJS, `node22`, the tree-sitter WASM files, and a new `@loghub/okf-access` package. The packaging, the dogfooded copy, the docs and a 5.0.0 major bump change to match. Four open questions in the requirements are still unanswered: whether to replace the hook's hand-kept copies of shared packages, throttling of full re-sends, stripping full external lines from `logs.body`, and a total byte cap per session.

**Wireframes**
- `wireframes/repo-okf-tab-external.svg`
  - Summary line chips: "3 external KBs" and "+1 external KB not tracked (limit 10)".
  - Versions: "5 KB folders, 1 older…, 1 left out". External rows carry chips "snapshot … (newest in period)", "plain folder, not in git" and "⚠ left out: over OKF_SNAPSHOT_MAX_FILES".
  - Footnote: "External rows: reference = newest snapshot of that bundle in the scoped sessions (any branch)".
  - Hot files: path = bundle chip + path relative to the bundle.
  - Explorer: external roots come after the in-repo roots.
  - Note: "Reads by Read, Grep, Glob, Bash (cat / sed -n) and PowerShell (Get-Content) all count".
- `wireframes/session-okf-tab-external.svg`
  - Same blocks in a narrow pane, with the chip "1 external KB".
  - External Versions row tooltip "External OKF bundle — outside this repository".
  - Hot files note: a sub-agent's Bash `cat` and a PowerShell `Get-Content` count.
- `wireframes/okf-kb-folder-select-external.svg`
  - Field label "KB FOLDER (N IN THIS REPO · M EXTERNAL)". Groups: "In this repo", then "External".
  - Option text "external · <abs root>". Non-git bundles carry "(non-git folder)" and left-out ones "⚠ left out (max files)".
  - Team view (B) lists only tracked bundles. Gitignored, non-git and stub bundles are absent: no row, no count, no label.

**Knowledgebase**
- `docs/knowledgebase/okf-usage.md`
  - Data flow: the hook's `getOkfPrefix`, then ingest Step 5d2 `storeAndBindOkfSnapshot`, then the writer, then the pure `buildOkfUsageView`.
  - Writer call sites: ingest, import, heal, recompute, shell-figures backfill.
  - Lifecycle: purge step c2/g/h plus `deleteOrphanOkfSnapshots`, the export/import lines, the team filter and the `OkfUsageResponse` invariants.
  - The client file map. The scenario for the tab is `@S-REPO-16`.
- `docs/knowledgebase/algorithms/okf-snapshot.md` (rows OS-01..OS-31)
  - Rules 1–10: walk, globs, 8192-byte head, deepest root, fail-closed `check-ignore`, id canon, cache entry `[mtimeMs,size,sha256,meta]`, 8 MiB meta guard.
  - Rows file and test format: kinds `detect` / `compare` / `order` / `meta` / `id`, trees under `<tmp>/repo`, and a `../` key lands beside the repo.
  - Supports the new external rows. The walk-up becomes its own rules section.
- `docs/knowledgebase/algorithms/okf-access-extraction.md` (rows OA-01..OA-45)
  - Rule 3: `toAbsolute`, then `resolveRepoPath`, and a non-match drops the path. This is what FR-9 extends.
  - Rule 4 op table, glob static prefix, rule 6 keys, rule 8 byte split.
  - Row format: `input.roots` defaults to `/work/acme-app`. OA-12 is the "outside every root" row.
- `docs/knowledgebase/algorithms/okf-usage-counting.md`
  - Rule 1: `bundleOfPath` takes the deepest root.
  - Rule 16: `pickReferenceRoot` prefers main/master, and on a tie the earlier list item wins. FR-11 reuses the tie rule without the branch preference.
  - Rule 18: team filter. Rules 19–20: `bundle` filter and `bundleRoots`. Test kinds `view` / `teamFilter` / `reference`.
- `docs/knowledgebase/repo-local-packages.md`
  - Package layout: ESM, `.ts` imports, erasable syntax, no dependencies.
  - Parser-backed packages use structural types and take the parser as a parameter.
  - Server: `file:` dependency plus the jest transform. Client: alias.
  - Its own text says "The hook does not use packages". That changes with this task.
- `docs/knowledgebase/hook-system-overview.md`
  - "Where the code lives": `HOOK_JS_FILES`, `assertHookFilesComplete`, generated `HOOKS_JSON`, and a dogfooded copy that is refreshed by hand.
  - Injected `artisyn` lines and the backlog OKF rule.
  - Design rules this task overturns, so the KB must be updated: "Node.js built-ins only" and "Transparent code only — no … WASM, minified or bundled blobs".
- `docs/knowledgebase/hook-api-versioning.md`
  - § `okfSnapshotId`/`unknownOkfSnapshotId` (l.807): the ref/full loop, the in-flight check through `upload_queue.okf_snapshot_id`, and the compatibility table.
  - § OKF snapshot metadata (l.853).
  - Body limits: `LOGS_MAX_BODY_MB` is 2500 by default and **64 in public mode** (l.684). That is the limit behind the FR-4 budget AC.
- `docs/knowledgebase/twins-and-cross-cutting-rules.md`: read before adding constants that exist in both the hook and the server (`OKF_*` limits).
- `docs/knowledgebase/test/index.md`: the scenario stand and contract registry conventions.

**Existing patterns**
- **Hook detection and snapshot**: `hook/.claude/telemetry_tool/okf-snapshot.js`
  - `detectOkfBundles(projectRoot, exclude)` walks from one root.
  - `hasOkfFrontMatter` and `readHead` (8192 bytes) are the FR-2 test.
  - `checkIgnored` runs one `git check-ignore --stdin -z` and fails closed. `gitWithInput` is in `git-context.js`.
  - `hashFiles(projectRoot, relPaths, workDir)` keeps a single-section cache keyed by `treeKey`. FR-4 needs per-root sections.
  - `buildOkfSnapshot` drops the whole snapshot when files exceed `OKF_SNAPSHOT_MAX_FILES`.
  - `buildOkfSnapshotRef`.
- **Hook state**: `okf-state.js`
  - `readState` keeps unknown keys, so new keys are safe for older hooks.
  - `writeState` writes atomically through tmp + rename.
  - `rememberOkfSnapshot` / `forgetOkfSnapshot` cap the known list at 20.
  - `OKF_STATE_VERSION` = 1 must not change.
- **Hook upload**: `send-logs-hook.js`
  - `getOkfPrefix()` (l.2329), `setOkfFull`, `commitOkfReport(unknownOkfSnapshotId)` (l.2360).
  - The `artisyn` prepend block (l.2660–2690) covers both the current session and the backlog.
  - The current session's `artisyn` is uploaded **last**: `currentArtisynEntries` runs after `mainPass` (l.2949). Transcripts of the tree are enumerated as `filesToProcess` (`claude-subagent` and workflow `agent-*.jsonl`, l.1884–1950).
  - The project root comes from `getGitRoot(cwd)`. It resolves the **main** checkout through `--git-common-dir` (`git-context.js:113–126`). The worktree root is `rev-parse --show-toplevel` (l.164).
  - The anchor is `hook-guards.js` `resolveSessionCwd` (GH-236, hook 4.3.0, done).
- **Per-file append offsets**: `upload-skip.js` `readManifestV2`, `appendBytes` / `appendLines` (ManifestV2Entry). Use these for "each transcript since its own last uploaded offset".
- **Hook config**: `env-context.js` `normalizeOkfConfig`, defaults `okf: { exclude: [] }` (l.128, 205, 237). Add `external` here.
- **Self-check**: `hook-log.js:120` `--self-check` (`selfCheck:'ok'`). Each entry point calls it.
- **Hook build**: `scripts/build-hooks-installer.js`
  - `HOOK_JS_FILES` (l.97) and `assertHookFilesComplete` (l.207) become an entry-point check.
  - Plugin files are written at l.501–503.
  - `HOOKS_JSON` drift is checked against `INSTALL_HOOK.md`.
- **Hook tests**: `hook/scripts/run-tests.js` runs `node --test` over `__tests__/*.test.js`. The `hook-tests` entry is at `.claude/repo_config/repo-health-checks.json:142`.
- **Hook package**: `hook/package.json` has `engines >=22` and devDependencies limited to eslint. The hook version is 4.3.1.
- **Bundler available**: esbuild `^0.28.1` is already in `server/package.json` devDependencies.
- **Server snapshot module**: `server/src/logs/okf/okf-snapshot.ts`
  - `extractOkfSnapshot` validates: id regex, `schemaVersion === 1`, `bundles` array, `OKF_SNAPSHOT_MAX_BYTES` 10 MB. An invalid line is logged and skipped. This is the template for FR-8a.
  - `normaliseSnapshot`, `storeOkfSnapshot` (ON CONFLICT DO NOTHING), `bindSessionOkfSnapshot` (`IS NULL`), `isOkfSnapshotKnown` (stored row, or an `upload_queue` row in `PENDING_QUEUE_STATUSES`).
  - `deleteOrphanOkfSnapshots`, `resolveRootSessionDbId` (`topAncestorIdsSql`), `storeAndBindOkfSnapshot`.
  - Callers (ce): `LogsService.upsert` and `LogsService.writeImportedLog`.
- **Upload controller**: `server/src/logs/logs-v2.controller.ts`
  - `resolveUnknownOkfSnapshotId` (l.722) runs on the single-upload path (l.405) and the chunk-complete path (l.612).
  - The in-flight id comes **only from query params** (`queuedOkfSnapshotId`, l.112). It is passed to `uploadQueueService.saveChunk` / enqueue as `upload_queue.okf_snapshot_id` (schema l.2262).
  - The controller does not parse the body; ingest runs asynchronously from the queue.
- **Non-activity line list**: `server/src/logs/artisyn-extractor.ts:98`. New line types must not count as activity. Per FR-4 they also carry no `timestamp`.
- **Extraction**: `server/src/logs/okf/okf-access-extractor.ts`
  - `accessesOfCall` (l.280) has a `resolve` closure: `toAbsolute`, then `resolveRepoPath`. Path-producing helpers: `toAbsolute`, `globStaticPrefix`, `hasExtension`, `readRange`.
  - `ExtractOkfAccessOptions` (`snapshotFiles`, `bundleRoots`).
  - Parsers are a parameter (`ShellParsers`).
  - `resolveRepoPath` is in `change-surface/path-normalise.ts:267`: case-insensitive, `/` boundary, `msysToWindows` fallback. This is the model for external-root matching and key normalisation.
- **Facts route**: `okf-facts.service.ts:113` has its own `resolve` with `resolveRepoPath`. It is a second place to extend for FR-9.
- **Access writer**: `okf-access-writer.ts`
  - `loadSnapshotForNode` (l.51) returns files plus `bundleRoots` from the root's single bound snapshot.
  - `rebuildSessionOkfAccess` and `rebuildOkfAccessForNodes(rootsOf)` are the only writers.
- **Read side**: `okf-usage.service.ts`
  - `getRepoOkfUsage` uses `pickReferenceRoot` (l.195–239). `getSessionOkfUsage` uses `loadRootSnapshot` (l.252–280).
  - `loadRootSnapshots` (l.461). `applyOkfTeamFilter` runs before `buildOkfUsageView`.
  - Response types are in `okf-usage.types.ts`, with `bundleRoots` at l.132, mirrored in `client/src/models/repositories.ts`.
- **Tree-sitter on the server**: `server-wasm-runtime.ts` `resolveWasm` looks in `__dirname/wasm/<name>` first, then falls back to `require.resolve`. `initTreeSitterRuntime` initialises once. `server-bash-parser.ts` / `server-powershell-parser.ts` use `readFileSync` plus `Language.load`. `scripts/copy-wasm.js` copies the WASM files to `dist/wasm/`. The FR-14 shared loader starts from here.
- **Pinned tree-sitter versions** (server and client identical): `web-tree-sitter` 0.27.1, `tree-sitter-bash` 0.25.1, `tree-sitter-powershell` 0.26.6.
- **DB schema**: `server/src/database/schema/index.ts`
  - `sessions.okfSnapshotId` (l.210, indexed l.237) and the `okfSnapshots` table (l.282).
  - The latest migration is `0111_effort_level_per_call.sql`, so the next one is 0112.
  - The `db-state-update` and `migrations-data-integrity` skills apply.
- **Export / import**: `repository-export-import.service.ts` `buildExportOkfSnapshotLines` (l.1053) adds the full line and the ref line to `artisyn.jsonl`. `export-import-zip.ts:90` holds `okfSnapshotId`.
- **Purge**: `sessions.service.ts` `purgeSessionChildData` (c2, g, h → `deleteOrphanOkfSnapshots`). The `teams.service.ts` sweep does the same.
- **Client**:
  - `client/src/viewer/pages/repository/okf/OkfFilterStrip.tsx`: label `KB folder (${bundleRoots.length} in this repo)` (l.229), `data-testid="okf-bundle-select"`, a selected bundle stays in the options (l.166).
  - `okf/view/*`: `OkfSummaryLine`, `OkfVersionsBlock` (already has a "not in git" chip), `OkfHotFilesTable`, `okf-explorer-tree.ts`, `okf-view-text.ts` (all fixed texts).
  - `session-log/okf/SessionOkfTab.tsx`.
  - The `ui-components` skill applies.
- **Tests that the plan extends**:
  - Algorithm, hook: `docs/algorithm-examples/okf-snapshot.json`, read by `hook/.../__tests__/okf-snapshot.algo.test.js`.
  - Algorithm, server: `okf-access-extraction.json`, read by `server/src/logs/okf/okf-access-extractor.algo.spec.ts` (real server parsers).
  - Algorithm, server: `okf-usage-counting.json`, read by `okf-usage-counting.algo.spec.ts`.
  - Contract: `server/test/contract/registry/f21-reports.ts` (`F21-okf-usage`, `-hot-files`, `-bundles`, plus the `okf_snap` oracle CTE), `f19-change-surface.ts` (session `okf-usage` route plus `okfReadsCtes`), `f16-post-turn.ts` (`F16-okf-facts*`), `f15-ingest.ts` (`F15-upload-unknown-okf-snapshot` / `-known-` show how to add a row for `unknownOkfExternalSnapshotIds`). Fixture world: `server/test/contract/fixtures/world-v1.sql.ts`.
  - Scenario: `tests/scenarios/repos/s-repo-16.spec.ts` (OKF steps 7–14; `helpers/okf.ts` `okfSessionTree` / `okfSnapshotBody`, `OKF_REPO_ROOT='/work/okf-repo'`).
  - Scenario: `tests/scenarios/hook/s-hook-09.spec.ts`. This is the real built-plugin hook OKF scenario (step 4b). It installs from the stand's `artisyn-hooks-installer.tgz`, so it covers FR-15/16.

**Open gaps**
- **No body-scan path in the upload controller.** FR-4 says the server takes external ids and full/ref only from body line types, with no query params. Today the controller never parses the body (which may be zstd/gzip) and only stages it into `upload_queue`. Ingest is asynchronous. The "in flight" half of the known check works only because `okfSnapshotFull=1` writes `upload_queue.okf_snapshot_id`. The plan has to choose one of:
  - decompress and scan the head of the `artisyn` body in the controller, on both the single and the chunk-complete path;
  - add a queue column or child table for in-flight external ids, filled by that scan;
  - accept a race and loosen "in flight".
  For chunked uploads the lines sit in chunk 0, but the response is only sent on complete.
- **Single-section hash cache and a whole-snapshot file cap.** `hashFiles` holds one `treeKey` section, and `buildOkfSnapshot` returns `null` over 20000 files. Both need refactoring so that roots, exclude bases and git roots are passed per root. The in-repo id must stay byte-identical, which means OS rows unchanged.
- **Detection input parsing in the hook.** The hook has no code today that walks transcript `tool_use` blocks into accesses. `edit-result-counts.js` and `advisor-evidence.js` parse transcripts for other purposes. There is also no defined contract for which offset per file to scan: the `appendBytes` of manifest v2, or a new per-session detection offset in `okf-state.json`.
- **New package split.** There is no `@loghub/okf-access` yet. The path-producing stage is interleaved inside `accessesOfCall` with `resolveRepoPath`, so the plan must define the split API: absolute path, op, range, pattern and folder flag. `okf-facts.service.ts` has its own resolve, which needs the same external fallback.
- **Shared tree-sitter loader.** No shared loader exists. The server one depends on `@nestjs/common` `Logger` and `__dirname/wasm`.
- **Hook bundling is entirely new.** None of these exist yet:
  - a bundler config, a build output folder, the `npm test` → build-first wiring, the `repo-health-checks.json` hook entry change;
  - a refresh script for `.artisyn/marketplace/plugins/log-hub-hooks/`, which is hand-copied today;
  - an update to `.claude/rules/hook.md` and CLAUDE.md.

  The KB design rules ("built-ins only", "no WASM / bundled blobs") and `user-docs/component-reference.md:126` ("no third-party dependencies, no native or minified code") must be rewritten. The 4.x → 5.0.0 upgrade must remove stale per-module scripts.
- **Client grouping.** There is no client model for external bundles. Field names (`key`, `label`, `external`, per-bundle `takenAt`) are "fixed in the plan". `bundleRoots` must stay for old clients.
- **Server design still open.** Stub-line handling in the counting view (versions row with `omitted`, the "+N not tracked" count field), the breakage-guard value for external keys per root session, and the exact stub-line cap are all unspecified.
- **Unresolved product questions** (requirements "Open Questions"): shared-package de-duplication in the hook, throttling of re-sends for an external KB that is being edited, stripping full external lines from `logs.body`, and a total byte cap per session.
- **Assumptions that need a PoC** (use the `poc` skill, under `docs/pocs/`):
  1. **esbuild bundling of `web-tree-sitter` 0.27.1 to CJS `node22`.** Check how its loader locates `web-tree-sitter.wasm` (`locateFile` / `import.meta.url` in the ESM build versus the CJS export the server uses). Check that `Parser.init` plus `Language.load(readFileSync(...))` works from a single bundled file. Measure tarball size and cold start.
  2. **FR-17 start-up cost.** Measure PostToolUse / SessionStart / Stop start-up of a bundled entry against 4.3.x (within 20 %). Confirm that WASM loads lazily, only in `send-logs-hook.js`.
  3. **Path shapes in real transcripts for reads outside the repo.** Check Read `file_path` on Windows (`D:\…` vs `D:/…`), Bash `cat /d/…` msys paths and `~` paths (which the extractor drops), and PowerShell `Get-Content` with a relative path after `Set-Location`. Also check how `cwd` looks when the agent `cd`s into a sibling repo.
  4. **Whether `rev-parse --show-toplevel` and `--git-common-dir`** (the main checkout) behave as FR-1 expects for linked worktrees. Today's OKF walk already starts at the **main** checkout root through `getGitRoot`, not at the worktree.
  5. **Cost of `git check-ignore` run inside a foreign repo** (another repo's `.gitignore`, `safe.directory` / ownership refusal on Windows network or other-user folders, which fails closed and hides the bundle in team views), and how `git` behaves on a non-git folder under a home directory that is itself a git repo.
  6. **Upload sizes.** Check the wire size (compressed) of 10 MB external plus 10 MB in-repo plus the transcript against the public-mode 64 MB `LOGS_MAX_BODY_MB`. A 20 MB `artisyn` body is chunked at `CHUNK_SIZE_BYTES` = 900 KiB (921,600 bytes), so 20 MiB (20,971,520 bytes) gives ⌈20,971,520 / 921,600⌉ = 23 chunks. Check chunked behaviour for that body.
  7. **Old-server compatibility.** Confirm an old server skips the `okf-external-snapshot(-ref)` line types: `artisyn-extractor`'s non-activity / session-span rule, and every extractor that tolerates lines without a `timestamp`.
