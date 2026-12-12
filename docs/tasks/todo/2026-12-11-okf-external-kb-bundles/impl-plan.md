# Implementation plan — OKF Tabs: Knowledge Bases Outside the Session Repository

## TL;DR

- **External KB = metadata snapshot, nothing more.** The hook finds an external OKF base from the
  `.md` / folder accesses in the transcripts it is uploading, walks up to the outermost OKF
  `index.md`, builds that root's snapshot with the existing `okf-snapshot.js` rules (paths, size,
  hash, front-matter meta — ~255 B per file, ~0.25 MB for 1,000 files, measured) and sends it as a
  new additive artisyn line `okf-external-snapshot`.
- **No ref protocol, no new query params, no new response fields for external bundles** (owner
  decision 2026-12-12). The hook sends the full line for a root on the session's first upload that
  sees it and whenever its snapshot id changes; otherwise nothing. Rejected: the requirements' ref
  lines + `unknownOkfExternalSnapshotIds` — the controller never inflates the body (FR-11 of
  `2026-12-10-otel-loss-waf-heal`), so a synchronous answer would have needed query params, and at a
  few hundred KB per line a resend-on-change is cheaper than the protocol.
- **Dropped as over-engineering for metadata-sized lines** (owner, measured in
  `research/snapshot-size-check.md`): the 10 MB per-upload budget with ref deferral, the
  `max-bytes` stub reason, throttled re-sends, a per-session byte cap, stripping lines from
  `logs.body`, the old-server state machine with daily re-check, the separate known-ids list, LRU
  accounting across hash-cache sections. Kept: per-bundle file cap and the existing 10 MiB line cap,
  10 external roots per session, `max-files` / `max-bundles` stub lines, the hash cache, opt-out.
- **Hook becomes a bundled build (hook 5.0.0).** esbuild (already used by the server) builds 11
  self-contained CJS entry points (`target: node22`) plus `wasm/` and `version.json` at today's
  folder depth; `hooks.json` commands unchanged. Tree-sitter loads lazily in the upload path only,
  with two V8 flags that cut process exit from ~300 ms–1.3 s to ~60–90 ms (PoC
  `docs/pocs/2026-12-12-0046-hook-esbuild-bundle/`). Rejected: Vite library mode — esbuild is
  already a repo dependency and the PoC built everything with one alias.
- **New repo-local package `@loghub/okf-access`**: the path-producing stage of the OKF access
  extraction plus the path helpers it needs (`toPosix`, `collapseDots`, `msysToWindows`,
  `resolveRepoPath`, the external-key normaliser); server and hook both use it. In the same task
  the hook's hand-kept copies are replaced by `@loghub/binary-stub`, `@loghub/tool-monitor` and
  `@loghub/pricing` (owner decision 2026-12-12).
- **DB:** additive migration `0112` — table `okf_external_snapshots` and binding table
  `session_okf_external_bundles`; the in-repo `okf_snapshot_id` binding is untouched.
- **External surface:** one new artisyn line type (also carried in export zips); two OKF usage
  routes get additive response fields and the facts route returns `ext:`-prefixed paths; new hook
  config key `okf.external`; hook plugin payload becomes bundled JS + WASM; no upload API change.

## Reference

Requirements: [requirements.md](requirements.md). Research: `research/findings-1.md`,
`research/transcript-path-shapes.md`, `research/snapshot-size-check.md`. PoCs:
`docs/pocs/2026-12-12-0046-hook-esbuild-bundle/`, `docs/pocs/2026-12-12-0047-okf-external-walk/`.

Where this plan departs from the requirements text (owner decisions 2026-12-12): FR-4's ref line,
`unknownOkfExternalSnapshotIds`, upload budget, old-server tracking, known-ids list and
`max-bytes` stub are replaced by "full line on first sight and on change"; open questions 1–4 are
answered (copies replaced in this task; no throttling; lines stay in `logs.body`; no per-session
byte cap). Plan's own choice under FR-14: the tree-sitter loader is a separate small hook module,
not shared with the server (see Hook — build).

## Architecture decisions

**Hook — detection**
- Detection runs in `send-logs-hook.js` over the `tool_use` blocks of exactly the transcript lines
  this run uploads (root `claude` log, subagent and workflow-agent logs), so it needs no offset of
  its own; the found roots accumulate per session in `okf-state.json`, and the current session's
  artisyn upload (already last) carries the lines. Backlog sessions follow the same rule.
- Accesses come from `@loghub/okf-access` (same tools and rules as the server); an access is external
  when it is outside both the main-checkout root (`getGitRoot`) and the worktree root
  (`--show-toplevel`). The PoC showed `cd` + relative path (39 % of real external reads) already
  resolves correctly; `~`, variable and UNC paths stay unsupported, as in-repo.
- Walk-up per FR-2 uses one directory listing per folder (finds `index.md` in any case and a `.git`
  entry, folder or file); the git-root stop comes from that `.git` entry, never from running git
  (35–55 ms per call). The walk stops before testing the home folder or a drive root, at 8 levels,
  and never picks a folder that contains the project root. Folder results are cached per session
  (cap 2,000 folders); a recorded Write/Edit of an external `index.md` drops that folder and its
  ancestors from the cache.
- The external root's git repo is the `.git` found by the walk; with none found the root is
  "not in git" and every file is `ignored: true` (fail closed). `git check-ignore` runs once per
  root with `cwd` = that repo root and paths relative to it (foreign absolute paths through the
  session repo fail with exit 128 — PoC); any git failure, timeout or "dubious ownership" = fail
  closed.
- Snapshot building reuses `okf-snapshot.js` refactored to take (walk root, git root, exclude base,
  cache section) as parameters; the in-repo call keeps its exact arguments, so the `okf-snapshot`
  line and id stay byte-identical (all OS rows unchanged). `OKF_SNAPSHOT_MAX_FILES` applies per
  external root on its own.
- The hash cache of each external root lives in its own file under the hook state dir (name =
  first 16 hex of sha256 of the key), not in `okf-state.json` (20,000 files ≈ 6.4 MiB of cache);
  a file unused for 30 days is deleted on prune.
- Containment: when a newly found root contains a tracked one, the session's state replaces the
  inner key by the outer one (the inner bundle then travels as a nested bundle of the outer
  snapshot). Unwalkable root on an upload (gone, not OKF any more, git timeout): nothing is sent for
  it and the reason is logged; the server keeps the last bound snapshot.
- Sending: per session and root the hook keeps `lastSentId`; it emits the full line when the id
  differs and records it only after the artisyn upload succeeds. Accepted gap: a line the server
  accepted but could not bind (old server upgraded mid-session, a skipped line) is not resent while
  the KB is unchanged; the next session sends it again. Roots beyond
  `OKF_EXTERNAL_BUNDLES_MAX` = 10 (first-detection order, never reordered) and roots over the file
  cap go as stub lines (`omitted`, no files), at most `OKF_EXTERNAL_STUBS_MAX` = 50 per session;
  roots past that are only counted (`droppedRoots`), so nothing is hidden silently.
- Opt-out `okf.external: false` in `log-hub.json` skips detection entirely (normalised in
  `env-context.js` next to `okf.exclude`).

**Hook — build**
- Build output folder `hook/build/` (gitignored) mirrors the plugin layout; entries = every script
  Node starts directly (hooks.json commands, spawned scripts, `BIN_FILES`, the installer
  bootstrap — 11 in the PoC); `version.json` and `wasm/` next to them.
- The tree-sitter loader is a small hook module (lazy `require('web-tree-sitter')`,
  `locateFile` → `wasm/`, `Language.load(bytes)`, `--no-wasm-tier-up` and
  `--no-wasm-dynamic-tiering` set before the first compile); the server keeps its own loader
  (Nest logger, `dist/wasm`). Rejected: a shared loader package — 30 lines, different file
  locations and loggers.
- Grammar packages are installed with `ignore-scripts` and only their `.wasm` files are used; WASM
  files are copied by a direct `node_modules` path.
- `@loghub/*` imports resolve through esbuild aliases to `packages/*/src/index.ts`, the same way
  the client aliases them.
- Every in-repo consumer of the hook runs the build output, never the raw sources: corpus
  generation, the tool-wrap check project, the legacy-hook freezer, the scenario stand and the
  dev-stand supervisor (which now rebuilds the hook on change). The build emits source maps so
  scenario V8 coverage keeps attributing hook code to `hook/.claude/telemetry_tool/`.
- Upgrade 4.x → 5.0.0 replaces the plugin folder content so no stale 4.x module remains next to a
  bundle.
- The dogfooded copy `.artisyn/marketplace/plugins/log-hub-hooks/` stays tracked in git (a fresh
  clone must run its own hooks) and holds the non-minified bundles + `wasm/`; it is regenerated by
  the refresh script, never edited by hand. WASM files change only on a tree-sitter version bump.

**Package `@loghub/okf-access`** (contract shared by server and hook)
- `extractOkfAccessPaths(call, cwd, parsers) → { absPath, op, offset?, limit?, pattern?, folder }[]`
  — absolute paths before any root matching; no Node APIs (byte counts use `TextEncoder`).
- `normaliseExternalKey(path) → string | null` — lexical per FR-5 (`\`→`/`, upper-case drive, msys
  `/d/` → `D:/` only on Windows input, `\\?\` prefix dropped, no trailing slash, no `.`/`..`);
  `~`, relative and drive-relative paths → `null`.
- `resolveRepoPath(abs, roots)` moves here unchanged; the server's `path-normalise.ts` re-exports
  it. The `okf-pointers` → `okf-access-extractor` import cycle is broken by moving
  `globStaticPrefix` into the package; `okf-constants` keeps server-only settings in the server.

**Server**
- Ingest parses `okf-external-snapshot` lines of the root session's artisyn log next to
  `storeAndBindOkfSnapshot`; validation per FR-8a reuses `extractOkfSnapshot`'s checks; an invalid
  line is skipped and logged, the upload still succeeds. Breakage guard: 200 external keys per root
  session (logged and counted as a stub when hit).
- Binding is grow-only, latest upload wins per key; a replaced snapshot row is deleted in the same
  transaction when no binding points to it. Only a newly bound key triggers
  `rebuildOkfAccessForNodes` for that root.
- Extraction: a path `resolveRepoPath` drops is matched against the bundle roots of every external
  snapshot bound to the root (deepest bundle root wins, across snapshots); the row key is
  `ext:<bundle root>/<path in bundle>`. A nested bundle's metadata comes from the newest snapshot
  that contains it. The OKF facts service uses the same matcher. `OKF_EXTRACT_VERSION` is not
  bumped (no stored row changes meaning).
- Repository tab reference per external key: the snapshot bound to the scoped root session with the
  newest `startTime`, tie → earlier list item (FR-11). Team view: an external bundle is shown only
  when its files are not `ignored`; stubs are never shown in team views (FR-12).
- `loadSnapshotForNode`, orphan sweep (`deleteOrphanOkfSnapshots` + the teams sweep), purge,
  export (lines rebuilt from bound rows into `artisyn.jsonl`) and import (same ingest path) cover
  the external rows.

**Pre-existing bug, not in this task:** the in-repo walk checks `OKF_SNAPSHOT_MAX_FILES` before
`git check-ignore`, so a large ignored tree inside a repo drops the in-repo snapshot (confirmed by
both PoCs). Fixing it changes in-repo ids for affected repos; it gets its own follow-up task.

## External surface

**API**
- `GET …/:repoId/sessions/:sessionId/okf-usage` (`repositories.controller.ts`) and
  `GET …/:repoId/reports/okf-usage` (`reports.controller.ts`), response `OkfUsageResponse` —
  additive:
  - `externalBundles: { key: string; takenAt: string; ignored: boolean; omitted?: 'max-files' | 'max-bundles' }[]`
    — `key` = the normalised absolute root (also the label); `takenAt` = the reference snapshot's
    time; empty array when none.
  - `externalBundlesDropped: number` — roots past the stub cap (sum of the lines' `droppedRoots`);
    0 in team views.
  - `versions[]` rows of external bundles carry `external: true` (absent for in-repo rows) and the
    nested bundles of an external root appear as their own rows like in-repo ones.
  - `files[].bundle` / `folders[].bundle` = the external key; `files[].path` = the access key
    `ext:<key>/<path in bundle>`.
  - `bundleRoots` keeps listing in-repo bundles only (older clients unchanged).
  - Query param `bundle` accepts an external key. Auth/permissions unchanged.
  - Backward compatible: all fields additive; an old client ignores them and simply sees external
    rows in `files` / `versions` with a long `bundle` string.
- `GET /api/v2/okf-usage/facts` (`OkfFactsResponse`): `kbReads[].path`, `kbSeq` and `accessSeq`
  include external KB reads with the `ext:<key>/…` path; shape unchanged. Compatibility: these
  paths were always repo-relative before; a consumer recognises a non-repo path by the `ext:`
  prefix, and external reads no longer appear in `otherReadsTop`.
- Upload API (`POST /api/v2/logs`, `/logs/append`): **no change** — no new query params, no new
  response field.

**DB** (migration `0112_okf_external_snapshots.sql`, additive, no backfill — older sessions never
had external bundles)
- `okf_external_snapshots`: `user_id integer not null` (FK users, cascade), `id text not null`
  (64-hex content id), `bundle_key text not null`, `taken_at timestamptz not null`,
  `file_count integer not null`, `omitted text null` (`'max-files' | 'max-bundles'`),
  `body jsonb not null`, `created_at timestamptz not null default now()`; PK `(user_id, id)`.
- `session_okf_external_bundles`: `session_id` (FK sessions, cascade, the root session),
  `bundle_key text not null`, `user_id integer not null`, `snapshot_id text not null`,
  `bound_at timestamptz not null default now()`; PK `(session_id, bundle_key)`; indexes on
  `(bundle_key)` and `(user_id, snapshot_id)`.
- Column comments and `db_state.sql` per the `db-state-update` skill.

**Other**
- **Artisyn line `okf-external-snapshot`** (new, no `timestamp`): `{ type, schemaVersion: 1,
  okfExternalSnapshotId, key, takenAt, omitted?, droppedRoots?, bundles: [...same shape as
  okf-snapshot bundles, each with its absolute root] }`; `droppedRoots` (on the last stub line only)
  counts roots past `OKF_EXTERNAL_STUBS_MAX`; id = sha256 of the canonical body as for `okf-snapshot`; body
  ≤ `OKF_SNAPSHOT_MAX_BYTES`. Old server: unknown type without timestamp → skipped by the session-span
  rule and every extractor (`NON_ACTIVITY_LINE_TYPES` gets the new type on the new server).
  The `okf-snapshot` line, its `schemaVersion` and id are unchanged.
- **Repository export / import zip**: the root session's `artisyn.jsonl` gets one
  `okf-external-snapshot` line per bound key, rebuilt from the bound rows (as
  `buildExportOkfSnapshotLines` does for `okf-snapshot`); the zip's session JSON gets no new field.
  Import reads the lines through the same ingest path. An old zip imports with no external rows; a
  new zip on an old server has the lines skipped as an unknown line type.
- **Hook config** `okf.external: boolean` (default `true`) in `log-hub.json` / `log-hub.local.json`;
  older hooks ignore the key.
- **Hook state** `okf-state.json` gains a per-session `external` section (roots, `lastSentId`,
  folder cache); `OKF_STATE_VERSION` stays 1 (`readState` keeps unknown keys); per-root hash
  cache files under the hook state dir.
- **Plugin payload** (installer tarball and `.artisyn/marketplace/plugins/log-hub-hooks/`): bundled
  entry points + `wasm/` + `version.json` instead of 54 source files (tar.gz ~700–830 KiB vs
  ~377 KiB); `hooks.json` commands unchanged; hook 5.0.0, Node.js ≥ 22. Older installs keep working
  until upgraded.
- **New third-party runtime code shipped in the hook**: `web-tree-sitter` 0.27.1,
  `tree-sitter-bash` 0.25.1, `tree-sitter-powershell` 0.26.6 (WASM), listed in
  `user-docs/third-party-components.md`.

## Test coverage plan

- Algorithm — `docs/algorithm-examples/okf-snapshot.json` + a new walk-up rules section in
  `algorithms/okf-snapshot.md`: walk-up cases (deep file, nested bases, non-OKF index, git-root stop,
  home / drive root skipped, folder containing the project root, 8-level cap), key normalisation
  (Windows, msys, POSIX, `\\?\`), external line shape, unchanged in-repo id. Run by the existing
  `okf-snapshot.algo.test.js`, which also runs the external-path rows of
  `okf-access-extraction.json` through the hook build.
- Algorithm — `okf-access-extraction.json`: external root match, `ext:` key namespace, msys / drive
  forms, worktree read of the main checkout stays in-repo, overlapping roots (deepest wins).
- Algorithm — `okf-usage-counting.json`: external reference (newest `startTime`, tie rule), team
  filter hides ignored / non-git / stub bundles, `externalBundles` invariants.
- Algorithm — `okf-task-context.json` (`algorithms/okf-task-context.md`): an external KB read
  counts as a KB read in task context.
- API contract — existing rows in `f21-reports.ts` (repo OKF usage), `f19-change-surface.ts`
  (session OKF usage) and `f16-post-turn.ts` (facts) extended with an external bundle in the
  fixture world.
- Scenario — `@S-REPO-16` (`tests/scenarios/repos/s-repo-16.spec.ts`): a step with a session that
  reads a KB in a sibling folder (Read, Bash `cat`, PowerShell `Get-Content`, a subagent read);
  `@S-HOOK-09` (`tests/scenarios/hook/s-hook-09.spec.ts`): the real bundled plugin detects a sibling
  KB and sends the line — this also covers the bundled build and packaging.
- Scenario — `@S-REPO-16` also covers the binding lifecycle: N content-changing uploads leave one
  external snapshot row, a malformed external line is skipped while the upload succeeds, session
  purge removes the external rows.
- Scenario — `@S-REPO-09` (export / import): an exported session with an external bundle imports
  with it.
- Scenario — `@S-INST-02` or the installer scenario that already upgrades a hook
  (`tests/scenarios/installer/`): a 4.x → 5.0.0 upgrade leaves no stale module.
- Scenario — `@S-REPO-16` also asserts scope: the KB's own repository, registered in Log Hub, shows
  no reads from the other repository's session.
- Not covered by a test, reviewed in code: the 200-key server breakage guard, and "new hook → old
  server" (the stand runs only the current server; an old server skips a line with an unknown type
  and no `timestamp` per `NON_ACTIVITY_LINE_TYPES` / the session-span rule).

## Visual/UX notes

Per the three wireframes: summary chips "N external KBs" / "+N external KBs not tracked (limit
10)"; Versions rows for external bundles with the chip "external · `<key>`", the reference
snapshot time, "plain folder, not in git" and "left out: over OKF_SNAPSHOT_MAX_FILES" chips;
Hot files show the bundle chip + path in the bundle; Explorer lists external roots after in-repo
ones; the KB folder select has "In this repo" and "External" groups and the label
"KB folder (N in this repo · M external)"; in team views hidden bundles leave no trace. Fixed texts
go to `okf-view-text.ts`; follow the `ui-components` skill.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | `@loghub/okf-access` package | 5 | first: server and hook both build on it |
| 2 | Hook bundled build and packaging | 7 | needs 1 only for the alias wiring |
| 3 | Hook: shared packages instead of hand-kept copies | 4 | needs 2 |
| 4 | Hook: external KB detection and lines | 6 | needs 1–2 |
| 5 | Server: schema, ingest, binding, lifecycle | 6 | consumes the line contract of External surface |
| 6 | Server: extraction and facts | 4 | needs 1 and 5 |
| 7 | Server: OKF usage read side | 5 | needs 6 |
| 8 | Client: OKF tabs | 5 | needs 7's response contract |
| 9 | Docs | 5 | after 2–8 |
| 10 | Tests | 7 | last |

### Chunk 1 — `@loghub/okf-access` package
The path-producing stage of the OKF access extraction and the path helpers live in one repo-local package used by the server.
Where: `packages/okf-access/` (new), `server/src/logs/okf/` (extractor, pointers, constants), `server/src/logs/change-surface/path-normalise.ts`, server dependency wiring (no client alias — the client uses none of it)
- [ ] `packages/okf-access` exists with the layout and rules of `docs/knowledgebase/repo-local-packages.md` and exports the functions named in Architecture decisions → Package `@loghub/okf-access`
- [ ] The server's OKF extraction builds on `extractOkfAccessPaths`; `resolveRepoPath` / `collapseDots` / `msysToWindows` have one definition (the package) and `path-normalise.ts` re-exports them
- [ ] The `okf-pointers` ↔ `okf-access-extractor` import cycle is gone and the package has no Node API or NestJS import
- [ ] `normaliseExternalKey` gives `D:/work/kb` for `d:\work\kb`, `D:/work/kb/` and `/d/work/kb`, and `null` for `~/kb` and relative paths
- [ ] Server algorithm tests and typecheck pass with every existing `okf-access-extraction.json` row unchanged

### Chunk 2 — Hook bundled build and packaging
The hook ships as bundled CJS entry points plus WASM, built by esbuild, version 5.0.0.
Where: `hook/` (package.json, build script, `scripts/run-tests.js`, a tree-sitter loader module), `scripts/build-hooks-installer.js`, `.claude/repo_config/repo-health-checks.json`, `.artisyn/marketplace/plugins/log-hub-hooks/`, `.claude/rules/hook.md`, root `.gitignore`
- [ ] `hook/build/` holds one self-contained CJS file per directly started script (`target: node22`), `version.json` and `wasm/` at today's folder depth; no bundle requires anything but Node built-ins
- [ ] `npm run build:hooks-installer` builds the hook and packs the build output; the `HOOK_JS_FILES` check is an entry-point check; the build prints the tarball size; the dogfooded plugin copy is refreshed from the build by a script
- [ ] Tree-sitter loads only in the upload path, lazily, with the two V8 flags of Architecture decisions; every entry passes `--self-check`
- [ ] PostToolUse / SessionStart / Stop start-up time is within 20 % of hook 4.3.x, measured and recorded in the task notes
- [ ] Hook version 5.0.0; `install` / `upgrade` on Node < 22 exit 1 with the upgrade message; a 4.x → 5.0.0 upgrade leaves no stale 4.x module
- [ ] `npm test` in `hook/` builds first and its algorithm tests pass; `repo-health-checks.json` and `.claude/rules/hook.md` describe the build step
- [ ] Repo scripts that ran raw hook sources (corpus, tool-wrap check, legacy-hook freezer, scenario stand, dev-stand watcher) use the build output, and scenario coverage still reports hook files via source maps

### Chunk 3 — Hook: shared packages instead of hand-kept copies
The hook imports the shared packages instead of its plain-JS twins.
Where: `hook/.claude/telemetry_tool/` (`binary-stub.js`, `tool-wrap-names.js`, local cost math), `packages/binary-stub`, `packages/tool-monitor`, `packages/pricing` READMEs, `docs/knowledgebase/repo-local-packages.md`, CLAUDE.md "Shared packages"
- [ ] The hook uses `@loghub/binary-stub` (keeping the hook-only `stripNdjsonBinary`), `@loghub/tool-monitor` and `@loghub/pricing`; the replaced copies are deleted
- [ ] Hook algorithm tests that covered the copies pass unchanged against the build
- [ ] Package READMEs, `repo-local-packages.md` and the CLAUDE.md "Shared packages" paragraph say the hook consumes the packages through its bundle
- [ ] Hook output (uploaded bodies, local cost) is byte-identical for the existing algorithm rows

### Chunk 4 — Hook: external KB detection and lines
Uploads carry `okf-external-snapshot` lines for every external OKF root the session touched.
Where: `hook/.claude/telemetry_tool/` (`send-logs-hook.js`, `okf-snapshot.js`, `okf-state.js`, `env-context.js`, a new detection module)
- [ ] Detection, walk-up, git handling, caches and containment behave as in Architecture decisions → Hook — detection, using `@loghub/okf-access`
- [ ] Lines follow External surface → artisyn line `okf-external-snapshot`; full line only on first sight in the session and on id change, recorded after a successful upload; stubs for `max-bundles` / `max-files` capped at 50
- [ ] The in-repo `okf-snapshot` line and id are byte-identical (all OS rows unchanged) and never affected by external roots
- [ ] `okf.external: false` disables detection; detection cost over `OKF_DETECTION_BUDGET_MS` is logged
- [ ] An unchanged 1,000-file external KB costs one `stat` per file and no reads on the next upload
- [ ] A session reading a sibling KB only via a subagent, a Bash `cat`, a PowerShell `Get-Content` or a Glob registers the root

### Chunk 5 — Server: schema, ingest, binding, lifecycle
External snapshots are validated, stored and bound per root session, and follow the session through purge, export and import.
Where: `server/drizzle/migrations/` (0112), `server/src/database/schema/`, `server/src/logs/okf/okf-snapshot.ts`, `artisyn-extractor.ts`, `logs.service.ts`, sessions purge / teams sweep, `repository-export-import.service.ts`, `docs/knowledgebase/db_state.sql`
- [ ] Migration 0112 creates the tables of External surface → DB, with comments and `db_state.sql` regenerated
- [ ] Ingest validates each line per FR-8a, skips and logs invalid ones without failing the upload, and enforces the 200-key guard
- [ ] Binding is grow-only, latest wins per key, the replaced snapshot row is deleted in the same transaction when unreferenced; only a new key triggers the access-row rebuild of that root
- [ ] `okf-external-snapshot` is a non-activity line type
- [ ] Purge, orphan sweep, export and import cover the external rows; an old zip imports with none
- [ ] After N content-changing uploads of one bundle exactly one external snapshot row remains for that binding

### Chunk 6 — Server: extraction and facts
Reads of external KB files become OKF access rows and KB facts.
Where: `server/src/logs/okf/` (`okf-access-extractor.ts`, `okf-access-writer.ts` `loadSnapshotForNode`, `okf-facts.service.ts`)
- [ ] Paths outside every repo root match external bundle roots per Architecture decisions → Server → Extraction, producing `ext:<key>/<path>` rows
- [ ] Read, Grep, Glob, Bash and PowerShell accesses count with the existing byte split, range and op rules
- [ ] The facts route and task-context extraction treat external KB files as KB files
- [ ] `OKF_EXTRACT_VERSION` unchanged; sessions without external bundles produce identical rows

### Chunk 7 — Server: OKF usage read side
Both OKF usage routes return external bundles per External surface → API.
Where: `server/src/logs/okf/okf-usage.service.ts`, `okf-usage.types.ts`, the counting view, `applyOkfTeamFilter`
- [ ] Session route: external bundles from the root's bindings; repository route: per-key reference per FR-11
- [ ] `externalBundles`, `versions[].external`, `ext:` file paths and the `bundle` filter work per External surface; `bundleRoots` lists in-repo bundles only
- [ ] Summary, tokens, ≈ $, Versions, Wrong format, Hot files and Explorer count external bundles like in-repo ones; `OkfUsageResponse` invariants hold
- [ ] Team views hide ignored, non-git and stub external bundles completely
- [ ] A tab request loads at most one external body per key

### Chunk 8 — Client: OKF tabs
Session and repository OKF tabs show external bundles per the wireframes.
Where: `client/src/models/repositories.ts`, `client/src/viewer/pages/repository/okf/` (`OkfFilterStrip.tsx`, `view/*`, `okf-view-text.ts`, `okf-explorer-tree.ts`), `client/src/viewer/pages/session-log/okf/SessionOkfTab.tsx`
- [ ] The client model carries the additive fields of External surface → API
- [ ] Summary chips, Versions rows, Hot files paths and Explorer roots show external bundles as in Visual/UX notes
- [ ] The KB folder select has "In this repo" / "External" groups and filters by an external key
- [ ] Personal and team views both render; hidden bundles leave no row or count
- [ ] Visual check of both tabs against the wireframes

### Chunk 9 — Docs
Docs describe external bundles and the bundled hook.
Where: `docs/knowledgebase/` (`okf-usage.md`, `hook-system-overview.md`, `hook-api-versioning.md`, algorithm docs), `hook/INSTALL_HOOK.md`, `hook/README.md`, `user-docs/component-reference.md`, `user-docs/third-party-components.md`, CLAUDE.md
- [ ] `okf-usage.md` and `hook-api-versioning.md` describe the external line, binding and compatibility table
- [ ] `hook-system-overview.md` drops "built-ins only / no bundled blobs" and describes the build, entry points and WASM
- [ ] `user-docs/component-reference.md` and `third-party-components.md` state what is bundled, with licences
- [ ] `INSTALL_HOOK.md` (via `update-install-instructions`), `hook/README.md` and CLAUDE.md / `.claude/rules/hook.md` describe the build step and `okf.external`
- [ ] The algorithm docs gain the walk-up and external-match rules

### Chunk 10 — Tests
The three allowed test kinds cover the change.
Where: `docs/algorithm-examples/` (okf-snapshot, okf-access-extraction, okf-usage-counting), `server/test/contract/registry/` (f16, f19, f21) and fixture world, `tests/scenarios/repos/s-repo-16.spec.ts`, `tests/scenarios/hook/s-hook-09.spec.ts`
- [ ] Algorithm rows of Test coverage plan added; all existing rows unchanged and passing
- [ ] `okf-snapshot.algo.test.js` runs the external-path rows of `okf-access-extraction.json` through the hook build and they match the server
- [ ] Contract rows for both OKF usage routes and the facts route include an external bundle
- [ ] `@S-REPO-16` step: sibling-KB reads via Read, Bash, PowerShell and a subagent show in the session and repository tabs; a gitignored external KB is hidden in the team view
- [ ] `@S-HOOK-09` step: the installed bundled plugin sends `okf-external-snapshot` for a sibling KB, and a second unchanged upload sends none
- [ ] `@S-REPO-16` lifecycle and scope steps, `@S-REPO-09` export/import step, the installer upgrade step and the `okf-task-context.json` rows of Test coverage plan pass
- [ ] Full check set passes (`adlc-lh:check-health` final run)
