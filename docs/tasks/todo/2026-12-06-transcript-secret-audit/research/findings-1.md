---
type: "Note"
title: "Plan research findings #1 — transcript secret audit"
description: "Verbatim research-subagent report used as starting context for impl-plan.md (audit archive only)."
---

## Requirements summary
A server-side background scan of stored `claude` and `claude-subagent` transcripts (`logs.body`, a jsonb array of line objects). It uses secretlint in-process (`@secretlint/core` with `rule-preset-recommend` and `enableIDScanRule`), plus custom rules: Group 0/1 exact key shapes, Group 2 context detectors, Group 3 low-confidence keyword detectors, private keys including cut-off keys and keys with literal `\n`, and per-team regex patterns. It makes no network calls.

Each match is tied to its source field: `prompt` / `into:<family>` / `out-of:<family>` (found through `tool_use_id`) / `file-read` / `model-text` / `injected-meta` / attachment. Severity comes from the source.

A finding row stores the rule, mask (at most 4 leading + 2 trailing chars, rule + length only under 12 chars), an HMAC-SHA256 fingerprint keyed from a server secret, and a location with the value replaced. The value itself is never stored, logged or returned. A separate detector flags key-named files that git status lists as staged or tracked.

The scan runs after ingest using the house `SKIP LOCKED` + lease pattern. Appends are scanned incrementally, the backfill is paced by the rebuild governor, and a rule-set version or team pattern version change triggers a re-scan.

Other parts:
- A per-repo "secret files" setting, defaulting to Claude Code `permissions.deny` `Read(...)` rules. The hook sends these as a new optional field in the harness snapshot (the only hook change).
- UI: a repo Secrets report, owner-only details, team aggregates only in `transparent` mode, a warning when joining a transparent team, "OK, this finding" / "OK, this secret" with a Marked OK page and undo, Logs line markers, a red MCP-call card, and a session Secrets tab that moves (2nd with a red dot when it has open findings, last otherwise). Removal is by deleting the whole session.
- Tests: one `secret-detection` algorithm doc and rows file, contract rows, and one new dedicated scenario.

## Wireframes
These are details in the 10 SVGs that the FRs don't fully state:
- **report**: Secrets is a repo main tab between OTEL and Settings, with a "new" badge. It has three sub-tabs: Findings / Marked OK (N) / Key files in git. The header shows "Rule set v1 · scanned 214/220 sessions · backfill paused (CPU)". There are 5 summary tiles; one row per fingerprint with travel shown as origin → sources; an "Others" column with counts only; and occurrence rows with Open ↗ / OK, this finding / Delete session…. The "info · secret file read" row has its own action, **"OK, this file always"**.
- **key-files**: "Git status known for 180 of 220 sessions". Columns: File / In git (A, AM…) / Looks like / First seen / Still in git in. The OK actions are **"OK, this time"** and **"OK, this file always"**, i.e. OK scoped to a path in the repo. FR-15 doesn't list this third scope. The page also shows the list of patterns used and states the limits.
- **marked-ok**: one table for all three scopes (this secret / this finding / this file), each with Undo and a session count.
- **session-tab**: variants A (2nd, red dot, table of findings, an MCP warning row, Delete session), B (last, "✓ No leaks found · N marked OK ↗", "Scanned with rule set v1") and C (last, "⏳ Not scanned yet").
- **session-logs**: a strip above the log listing the findings with prev/next, a marker on each line with the mask chip and both OK actions, and a grey "OK" marker once a line is marked OK. Markers come from the findings table, keyed by message id + line.
- **mcp-call**: a red call card with "🔑 secret sent to MCP server" and an explanation naming the server, the tool and where the value was first seen ("line 44, read from .env"). Once marked OK the card turns grey with an OK chip.
- **settings**: a new "Secret files" settings tab between Session Attributes and Budgets. A: default from deny rules ("from session 7c03… · hook 3.6.0", Edit list / Reset to default). B: "No rules reported" plus why. Patterns use Claude Code `Read(...)` glob syntax.
- **team-patterns**: a section inside the existing Team › Settings tab. It shows "pattern version 3 · re-scan 180/220", a safety check line, examples with the mask result, ready-made templates to copy, and a disabled pattern with its reason (a **50 ms per-transcript** limit).
- **team-view**: member aggregate table (Rule / Source / Findings / Distinct secrets / Marked OK / People), a per-person table for the team owner, and the states "restricted → own only", "admin → No access", "non-member → 404".
- **team-join-warning**: a "⚠ Secret findings" block in the join dialog, shown for transparent teams only.

## Knowledgebase
- `docs/knowledgebase/upload-queue.md` and `twins-and-cross-cutting-rules.md` § Cross-cutting: any new job or queue uses a `FOR UPDATE SKIP LOCKED` claim by every cluster worker, a lease, retry, and a post-commit `notify()` nudge. New list or analytics reads must read derived tables, never `logs.body`. A new env var needs a line in `release-template/.env.example`. New lazy tabs join an existing lazy-group barrel (at most about 8–10 chunks).
- `algorithms/rebuild-load-governor.md`: call `RebuildGovernor.admit()` before each claim, `reportIdle()` when the queue is empty, and never drop work.
- `db-tables.md`:
  - Derived per-session tables are delete-then-insert.
  - The "version marker" pattern: `sessions.tool_usage_version` NULL means stale, re-queued at startup when below the current version; also `okf_extract_version` and `workflows_version` with a partial "pending" index.
  - Soft delete: `SessionsService.purgeSessionChildData` deletes every child table explicitly, because the kept `sessions` row means the cascade never fires. Findings must be added there.
  - Hard delete cascades.
  - `repo_config` (personal) and `team_repo_config` (team) are jsonb blobs that a settings PUT replaces whole, which is why monitored tools live in separate tables.
- `db-schema-code.md` + skills `db-state-update` / `migrations-data-integrity`: write migrations by hand with `COMMENT ON`, then run `npm run db:state`. Never run `drizzle-kit generate`.
- `server-endpoint-map.md`:
  - `RepositoriesService.assertRepoAccess(user, repoId, teamId?)` → 404 for anything not yours.
  - Team reads go through `teamMemberRepoRowsSelect` (current members only) and the `TeamScope` from `resolveTeamScope` (`accessMode`, `visibility`, `analyticsAllowed`).
  - List and aggregate routes filter rows; per-session routes answer 404; there is no admin bypass.
  - Literal route segments must be declared before parametric ones.
  - Every new route needs a row in `server/test/contract/registry/fNN-*.ts`.
- `authorization-and-authentificaiton.md`: team access modes and the "admin grants no session-data access" rule.
- `hook-api-versioning.md` + `algorithms/harness-snapshot.md`:
  - The snapshot is content-addressed. `computeSnapshotId` adds optional fields to the hashed form **only when non-empty** (the `gitStatus` precedent), so old ids stay stable.
  - The server stores the snapshot body as sent, so a new field needs no change on an old server.
  - The full body is re-sent only when the id is unknown (`unknownSnapshotId`). So if the deny rules are not part of the id, a changed deny list never reaches the server.
- `hook-system-overview.md` / `.claude/rules/hook.md`: a hook change means a version bump (now `3.5.1`; the wireframe says 3.6.0), `npm run build:hooks-installer`, refreshing the dogfooded copy under `.artisyn/marketplace/plugins/log-hub-hooks/`, and the `update-install-instructions` skill.
- `log-schema/attachment-types.md`: git status is in `prompt_snapshot.systemPrompt[]` and **also** in the `session_context` attachment's `context.gitStatus`.
- `client-routing-and-layout.md`, `client-component-map.md`, `session-log-view.md`: URL tab params, lazy groups, the Logs payload and `ToolCallView`.
- `algorithms/README.md`: one doc plus `docs/algorithm-examples/<name>.json`, loaded by `scripts/algo-docs/load-examples.cjs`. The jest test is `*.algo.spec.ts`. Add the doc to the README table and `index.md`.
- `test/scenarios.md`, `test/contract-tests.md`: the stand, the fixtures (`waitForQueueIdle`, `db-seed`, `ingest.ts`, `hook-process.ts`) and the world-v1 contract fixture.
- `user-docs-and-site.md`: a new `user-docs/` page plus a `nav.json` entry. Tour-10 checks that every help slug has a row.
- `git-hooks.md` + `.gitleaks.toml`: pre-commit, pre-push and CI gitleaks scans, with allowlists per path.
- `ui-principles.md`: "No access" wording and access messaging.

## Existing patterns

| Concern | Reuse |
|---|---|
| Background drain shape | `server/src/logs/tool-monitoring/tool-usage-rebuild.service.ts` (`ToolUsageRebuildService`): interval through `SchedulerRegistry`, `notify()` with rerun, `drainOnce` = `admit()` → claim with `SKIP LOCKED` → stamp the version **before** reading → work per tree under `pg_advisory_xact_lock` → a tree that keeps failing keeps its stamp. `session-reextract.service.ts` is a queue-table variant that reads one body at a time (`SELECT body::text … WHERE id=`). |
| Post-ingest nudge | `server/src/logs/logs.service.ts` ~L1088 (`upsert`) and ~L1313 (import): `this.toolUsageRebuild.notify()` etc. after commit. |
| Append / incremental | `LogsService.upsert` append mode (`ingest.appendStartLine`, `decideIngestAppend` in `ingest-append.ts`). The stored body is a jsonb array, so `jsonb_array_length(body)` gives a "lines scanned" watermark, and `jsonb_array_elements(body) WITH ORDINALITY` reads only the new lines. |
| Governor | `server/src/common/load-governor/rebuild-governor.ts` (`admit`, `reportIdle`); 13 callers found with `ce callers admit`. |
| Version-marker backfill | `sessions.tool_usage_version`, `session_stats.workflows_version` + `idx_session_stats_workflows_pending` (`workflows-backfill.service.ts`), `INGEST_VERSION` (`ingest-version.ts`). |
| Session purge | `server/src/sessions/sessions.service.ts` `purgeSessionChildData` (explicit list; `session_tool_usage` at ~L366). |
| Field extraction and source attribution | PoC `docs/pocs/2026-12-06-2022-transcript-secret-scan/scan.cjs`: `extractFields`, `toolFamily`, `userTextSource`, `toolDetail`, one `lintSource` call per transcript with an offset map and binary search, the Jira DC PAT base64 decode check, `mask`. The server has related tool-name sets: `edit-tools.ts` (`EDIT_WRITE_TOOL_NAMES`), `@loghub/bash-view` `shellOfTool`. |
| HMAC key derivation | `server/src/auth/cognito/cognito-tx-cookie.ts` `txKey`: `createHmac('sha256', SESSION_SECRET).update('lh_cognito_tx/v1')`. `SESSION_SECRET` is resolved env → `server_secrets` row → generated (`database/server-secrets.ts`), so it is stable across restarts. |
| Log Hub key format 2 | `server/src/api-keys/api-key.util.ts` (`API_KEY_SLUG_LENGTH` 6, `API_KEY_PART_LENGTH` 26, base36). |
| Repo access / team scope | `RepositoriesService.assertRepoAccess`, `resolveTeamScope` / `logs/team-scope.ts`, `logs/team-member-repos.sql.ts` `teamMemberRepoRowsSelect`; guards in `server/src/common/guards/` (`team-access`, `team-owner`). |
| Team-scoped config tables | `repo_tool_monitor_config` / `team_repo_tool_monitor_config` (kept outside `RepoConfigJson`); `team_repo_recompute_queue` + `TeamRepoRecomputeService` for team-triggered recomputes. |
| Hook settings read | `hook/.claude/telemetry_tool/skill-catalog.js` `readEnabledPlugins` reads user `claudeConfigDir/settings.json`, project `.claude/settings.json` and `.claude/settings.local.json` in that order, failing open. `harness-snapshot.js` has `buildHarnessSnapshot`, `computeSnapshotId` (append-only-when-non-empty rule) and `toMetadataOnlyUpload`. |
| Session tabs | `client/src/viewer/tab-ids.ts`: `SESSION_TABS` / `REPO_MAIN_TABS` / `SETTINGS_TABS` / `TEAM_TABS` + `TAB_REGISTRY` rows (group, `visible` predicate, `gate`); `assertRegistryMatchesArrays()` runs at load. `pages/repository/session-tab-groups.ts` (`visibleSessionRows`), `session-lenses.ts` (`LENSES` promoted lists, `lensRow`), `SessionLensRow.tsx`. |
| Red dot on a tab | `pages/repository/SessionTabTrigger.tsx` `SessionTabDecorations.toolsFailure` → `session-tools-failure-dot`, computed in `SessionDetailPane.tsx` (`tabVisibility`, `canSeeRawLogs` owner check). |
| Deep link to a Logs line | `targetToolUseId` path: `RepositoryView` → `RepositorySessionsPanel` → `SessionLogView.tsx` (~L118). The tool call card is `session-log/tool-call-view/ToolCallView.tsx`. |
| Session delete | `client/src/viewer/api.ts` `deleteSession`, `RepositoryView.tsx` `deleteSessionMutation` / `onDeleteConfirm`; server `DELETE /api/v1/sessions/:sessionId` (owner-only). |
| Repo settings tab | `pages/repository/RepositorySettings.tsx` (`value="monitored-tools"` section is the model). |
| Team settings tab | `pages/teams/TeamDetailPage.tsx` `PageTabsContent value="settings"` (currently `BudgetsSection`, gated on `canSeeOtel`). |
| Join warning | `client/src/viewer/lib/access-mode-copy.ts` `DISCLOSURE_TRANSPARENT_BULLETS`, shown by `components/teams/TeamDisclosureModal.tsx`, which is used both on invitation accept and in `PendingDisclosureGate`. |
| Tests | Algorithm example: `server/src/common/load-governor/rebuild-pace.algo.spec.ts`. Contract registry families `server/test/contract/registry/f01…f26` (the next free number is f27) + world-v1 fixture. Scenarios `tests/scenarios/<area>/s-*.spec.ts` + `helpers/` (`waitForQueueIdle`, `ingest.ts`, `hook-process.ts`, `teams.ts`, `api-key.ts`). Tours `tests/scenarios/tours/screen-registry.ts` + `tour-10-registry.spec.ts`: every new tab id and help slug must have a registry row. |
| Third-party list | `user-docs` slug `third-party-components` must list secretlint (MIT). |

## Open gaps
1. **Loading secretlint, which is ESM-only.** `@secretlint/core` is `"type": "module"` and `lintSource` is async. The server is `module: nodenext` (CommonJS), built with ncc, and its algorithm tests run in ts-jest CommonJS. Runtime is Node 26 (Dockerfile `node:26.14.0`), so `require(esm)` works at runtime. Whether jest 30's module loader can load it, and whether ncc bundles it, is not verified. The plan should include a quick spike or pick a fallback (dynamic `import()` with a loader shim like `server-wasm-runtime.ts`).
2. **secretlint messages contain the secret.** `message` is e.g. `found AWS Access Key ID: ${match}`. Only `ruleId`, `messageId` and `range` may be used; `message` and `data` must never be logged or stored. Consider `maskSecrets`. This matters for AC-5.
3. **Fake keys in the rows file and scenario fixtures will trip gitleaks** (pre-commit, pre-push, and the CI scan over full history). `.gitleaks.toml` already has a key-file path rule that is a twin of FR-9's name list. The plan must decide between generating values at runtime (as the PoC's `make-fixture.cjs` does), building them from parts inside the rows, or per-path allowlist entries.
4. **Incremental scan and attributing `tool_result`s.** An appended `tool_result` can refer to a `tool_use` in earlier lines. Without a stored `tool_use_id → {name, detail}` map, or a re-read of the earlier lines' `tool_use`s, the source of an append-only scan is unknown. Also, the line number in `logs.body` is the array index after malformed lines were dropped, not the file line.
5. **Deny rules in the harness snapshot.** They must go into `computeSnapshotId`'s hashed form, appended only when non-empty (the `gitStatus` precedent); otherwise a changed deny list never re-uploads. The server reads them from the latest stored `harness_snapshots` body. There is no existing reader for that yet.
6. **Session Secrets tab position (FR-17b).**
   - `tab-ids.ts` has one fixed order per scope, checked by `assertRegistryMatchesArrays`.
   - Lenses (`LENSES.promoted`) decide which tabs appear in the row at all, and the default lens is `cost`.
   - "2nd after Summary vs last" with one id `secrets` needs a new mechanism: either a dynamic order in `visibleSessionRows`/`lensRow`, or Secrets promoted in every lens when it has open findings.
   - The visibility context also needs fields for "is owner" and the scan state.
   - The wireframes still draw the old grouped tab bar.
7. **Team regex time limit (50 ms per transcript).** A JS `RegExp` can't be interrupted. Options are `vm.runInContext` with `timeout` or a worker. RE2 is out because it is a native binary. No regex-safety helper exists in the repo, so the check for nested quantifiers and backreferences must be written from scratch.
8. **"Backfill paused (CPU)" and the "scanned X / Y" header.** `RebuildGovernor` keeps its pause state in memory per worker and has no public getter. Showing it needs new state, e.g. a column or a heartbeat row.
9. **A third OK scope ("this file always", path in repo)** appears in the key-files and report wireframes but not in FR-15/16. The OK-marks table needs `finding` / `fingerprint` / `path` scopes.
10. **Team settings gating.** Team › Settings is shown only when `canSeeOtel` is true (the analytics rule), so plain members of a restricted team never see it. That conflicts with "members see the pattern list read-only".
11. **Transparent teams already let members read raw session Logs**, which hold the values (`resolveSessionLogsAccess`). FR-14's "aggregates only" limits the findings feature, not the transcript. This is accepted per "Common sense", but the plan should say so.
12. **Git status sources.** FR-9 names `prompt_snapshot` and `git status` output. The `session_context` attachment's `context.gitStatus` is a third source to include.
13. **Fingerprint key and `SESSION_SECRET` rotation.** The requirements derive the key from `SESSION_SECRET`. An alternative is a dedicated `server_secrets` row, which is not affected by rotation. A key id is needed to trigger a re-scan.
14. **Where the secret-files setting lives.** No existing pattern settles it: inside `RepoConfigJson` (replaced whole on each PUT, personal plus team-resolved) or its own table like monitored tools.
15. **New route and tab bookkeeping.** New route families need world-v1 fixture rows and registry entries. New tab ids (repo `secrets`, settings `secret-files`, session `secrets`) need rows in `screen-registry.ts` and the user-docs "All views" page.
16. **Small notes.**
    - The PoC pins `@secretlint/core` 14.1.0 with preset 13.1.0; the plan should pick the versions.
    - The installed `node_modules` is 2.9 MB.
    - The hook version goes from 3.5.1 to 3.6.0 (the wireframe already says "hook 3.6.0").
