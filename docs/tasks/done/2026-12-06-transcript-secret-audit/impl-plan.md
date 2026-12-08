---
type: "Plan"
title: "Secret Leak Audit in Session Transcripts — implementation plan"
description: "Server-side secretlint scan of claude transcripts into a findings table, repo/session/team UI, team regex patterns, hook deny-rules field."
---

# Implementation plan: Secret Leak Audit in Session Transcripts

## TL;DR

- **New server module `server/src/secrets/`** (Nest `SecretAuditModule`): a pure detection +
  attribution engine (one algorithm, `secret-detection`), a background scan service, and the API.
  It reuses the house job shapes: the `ToolUsageRebuildService` drain (interval, post-commit
  `notify()`, `RebuildGovernor.admit()`) with the upload queue's `SKIP LOCKED` claim, lease and
  attempts (`upload-queue.service.ts`). No new process, no queue library.
- **New dependency `@secretlint/core` 14.1.0 + `@secretlint/secretlint-rule-preset-recommend`
  13.1.0** (MIT, pure JS), pinned exactly. It is imported statically like `jose`. The server jest
  config's `transformIgnorePatterns` exception grows from `jose` to the secretlint ESM tree
  (PoC `docs/pocs/2026-12-07-0013-secretlint-esm-load/`: runtime, `ncc` bundle and jest all
  proven). Rejected: a dynamic `import()` loader shim, which is not needed. Rejected: the full
  `secretlint` CLI package, which pulls in node/formatter/config-loader for the same preset.
- **DB: 6 new tables plus one new `server_secrets` row, no change to existing data**:
  - `secret_scan_state`, one row per transcript `logs` row;
  - `secret_findings`;
  - `secret_ok_marks`;
  - `repo_secret_files`;
  - `team_secret_patterns`;
  - `team_secret_pattern_versions`.

  Findings go in the soft-delete purge list. Hard delete removes them by FK cascade.
- **Re-scan trigger is one config key per transcript.** It is a hash of the rule-set version, the
  fingerprint key id, the applicable team pattern versions and the repo's secret-file list.
  - The rule-set version and key id are checked set-based at startup.
  - Pattern edits, secret-file edits, team membership changes and team repo-list changes mark the
    affected rows pending when they happen.
  - The drain recomputes the key per row and re-scans only when it differs.

  Rejected: separate version columns per input with separate backfill jobs, which would mean four
  mechanisms for one re-scan.
- **Fingerprint key: a dedicated `server_secrets` row, `secret_fp_key`**, generated once and
  independent of `SESSION_SECRET`. This deviates from the requirements' "derived from
  `SESSION_SECRET`" note: with a derived key, rotating the session secret would break every link
  and every "OK, this secret" mark. The `server_secrets` name/value table already exists, so this
  adds no new mechanism.
- **Team regexes run in `node:vm` with a per-transcript `timeout`.** The PoC stopped catastrophic
  regexes at about 62 ms with a 50 ms limit, at 0.34 ms overhead per call. Rejected: RE2 (a native
  binary) and a worker pool (heavier, not needed).
- **Hook 3.5.1 → 3.6.0: one new optional snapshot field, `denyReadRules`.** Each entry is tagged
  with the settings file it came from (`user` / `project` / `local`).
  - The user and local entries are personal: they are dropped on a metadata-only upload (the FR-23
    precedent) and are never shown to a non-owner.
  - The field joins the snapshot id hash only when non-empty, following the `gitStatus` precedent.
  - Backward compatible both ways.
- **External surface:**
  - 15 new `/api/v1` routes (repo report, key files, OK marks, secret-file setting, session
    secrets, team aggregates, team patterns);
  - the new snapshot field;
  - two optional env vars (`SECRET_SCAN_INTERVAL_MS`, `SECRET_SCAN_BATCH`);
  - new tabs.

  No existing route or column changes. Details in External surface.
- **Deviation, cross-person linking is narrower than FR-8 / FR-13 read literally.** The report
  counts other people holding the same secret only within a team that both people belong to and
  that has the repo. Rejected: counting across all users and repos, which would let anyone test
  whether someone else holds a given key. AC-6's two users share a team in the scenario.
- **Fixtures never contain a literal fake key.** Algorithm rows store each value as an array of
  parts that the table test joins, and the scenario generates its values at runtime. Rejected: a
  `.gitleaks.toml` allowlist entry per value. There are about 100 rules, and GitHub push protection
  would still block checksum-valid fakes.

## Reference

[requirements.md](requirements.md) ([secret-rules.md](secret-rules.md), wireframes in `wireframes/`).

## Architecture decisions

**Detection and attribution**

- **Engine.** Detection is one `lintSource` call per scanned text block (the PoC shape: fields
  concatenated, with an offset map and binary search), plus custom rules written as secretlint
  rules or plain matchers in the same engine.
- **What leaves the scanner.** Only `ruleId`, `messageId` and `range`. secretlint's `message` and
  `data` carry the secret (PoC), so they are dropped right after the call and never logged.
- **Most specific rule wins.** When several rules match the same range, Group 0/1/preset beats
  Group 2, which beats Group 3. Team patterns rank with Group 1.
- **Attribution.** Line → fields → source per FR-5, following the PoC's `extractFields` /
  `toolFamily`. The family sets reuse the server's existing tool-name sets (`edit-tools.ts`,
  `@loghub/bash-view` `shellOfTool`); MCP is `mcp__<server>__<tool>`, so the server name comes from
  the tool name.
- **Incremental attribution.** On an append scan, a `tool_result` resolves its `tool_use_id`
  through `open_tool_uses`, a small jsonb map in `secret_scan_state` of tool calls whose result has
  not been seen yet. An id that cannot be resolved gets the source `out-of:other`.
- **Line number.** The line is the index in the stored `logs.body` array (what the Logs view
  addresses), not the original file line.
- **Git-status sources.** The key-file detector (FR-9) reads three sources:
  - the `gitStatus` section of `prompt_snapshot`;
  - the `session_context` attachment's `context.gitStatus`;
  - `git status` output in a shell `tool_result`.

  The scan state records `has_git_status` for the "git status known for X of Y" line.
- **Secret file read.** "Secret file read" (informational) is a finding written at scan time when a
  file-read tool path matches the repo's secret-file list. Changing the list changes the config
  key, which re-scans the repo.

**Masks and fingerprints**

- **Mask.** At most 4 leading and 2 trailing chars, plus the length. A value under 12 chars shows
  the rule and length only. A private key shows its header type and body length.
- **Fingerprint.** HMAC-SHA256 keyed by the `server_secrets` row `secret_fp_key`: 32 random bytes,
  created on first use, resolved like `resolveSessionSecret` but with no env override.
- **Key id.** The fingerprint key id is the first 16 hex chars of SHA-256 over the key. It is part
  of the config key, so a replaced key (e.g. a DB restored without that row) re-scans everything.
- **What the API exposes.** A `secretId`, the first 16 hex chars of the fingerprint. The full HMAC
  never leaves the server.

**Scan job**

- **Claiming.** `SecretScanService` follows the `ToolUsageRebuildService` drain shape (interval,
  `notify()`), and takes its claim, lease and attempts from `upload-queue.service.ts`:
  1. `admit()`;
  2. claim pending `secret_scan_state` rows with `FOR UPDATE SKIP LOCKED` and a lease;
  3. read one body at a time;
  4. write findings and state in one transaction;
  5. `reportIdle()` when nothing is pending.

  A row that keeps failing keeps its attempt count and is retried with backoff. It is never
  dropped.
- **Enqueue on ingest.** `LogsService.upsert` and import upsert the state row as pending **inside
  the ingest transaction** for `claude` / `claude-subagent` logs, the `ToolUsageRebuildService`
  "mark stale in the same transaction" precedent, and call `notify()` after commit. This is the
  only ingest-path cost.
  - When the upload was not an append (`decideIngestAppend` chose a full replace), the same write
    resets `lines_scanned = 0`, so the earlier lines are never assumed unchanged.
  - The state also stores `scanned_body_rev`. The backfill pass re-marks any row whose
    `logs.body_rev` (set by the existing `logs_body_guard` trigger) differs, which catches every
    other write path. This is the `LogBodyGzService` precedent.
- **Full scan vs append scan.**
  - A full scan runs when `config_key` differs or `lines_scanned = 0`. It deletes the transcript's
    findings and inserts new ones.
  - An append scan runs when only `lines_scanned < jsonb_array_length(body)`. It reads only the new
    elements (`jsonb_array_elements … WITH ORDINALITY` from `lines_scanned`) and inserts.
- **Backfill.** The drain's first passes, each under `admit()` (not in `initializeDatabase()`, and
  not blocking start-up), do two set-based steps in batches:
  - insert pending state rows for transcripts that have none;
  - mark pending the rows whose `rule_set_version` or `fp_key_id` differs from the current one.
- **Invalidation.** One helper runs one `UPDATE … SET pending = true` over the affected
  transcripts. It is called on:
  - a team pattern create / update / delete or a timeout-disable, covering current members'
    sessions in the team's repos;
  - a team member joining or leaving, covering that user's sessions in the team's repos;
  - a repo added to or removed from a team, covering current members' sessions in that repo;
  - a secret-file setting PUT / DELETE, covering the repo's sessions.

  Switching a team's access mode changes no findings (it only changes who can read aggregates), so
  it triggers nothing. The drain recomputes `config_key` per row and only clears `pending` when the
  key is unchanged and no lines are new.
- **Team patterns at scan time.** A transcript gets the enabled patterns of every team whose repos
  contain the session's repo and whose current members include the session's owner. Each pattern
  runs once per transcript in a fresh `vm` context with `timeout: 50` ms. That is the wireframe's
  per-transcript limit: a linear regex took 0.9 ms over 2 MB in the PoC, so 50 ms disables only
  runaway patterns, not large inputs.
  - On timeout, the pattern gets `disabled_reason = 'time-limit'` and its team version is bumped.
  - The current transcript is finished without that pattern.
- **Regex safety check on save.** A pure function rejects nested quantifiers (a quantified group
  that contains a quantifier) and backreferences (`\1`… and `\k<…>`). It is part of the
  `secret-detection` algorithm.

**OK marks**

- **Per user.** Marks are written only by the owner of the sessions involved. `finding` and
  `secret` marks are not tied to a repo, since the finding / fingerprint already identifies them.
  `file` marks carry the `repo_url` with the path.
- **Scopes.**
  - `finding`: a stable `occurrence_key`, a hash of log id + line + field index + rule + range
    start. It holds no secret-derived part, so it survives a full re-scan and a key change.
  - `secret`: a `secretId`, plus the set of sources the secret had when it was marked.
  - `file`: a repo-relative path, for key-file and secret-file-read findings ("OK, this file
    always" in the wireframes).
- **Open or OK is computed at read time.**
  - A finding is OK when a `finding` mark matches its `occurrence_key`, or a `secret` mark matches
    its `secretId` and its source is in the mark's sources, or a `file` mark matches its
    `file_path`.
  - A new source therefore re-opens the secret, with no write needed.

**Read model and access**

- **Reads.** Report, session and team routes read only `secret_findings` / `secret_ok_marks` /
  `secret_scan_state`, never `logs.body`.
- **Repo and session access.** Repo routes go through `RepositoriesService.assertRepoAccess`.
  Session routes are owner-only and answer 404 otherwise.
- **Team access.**
  - Team routes use `resolveTeamScope` + `teamMemberRepoRowsSelect` (current members only).
  - Aggregates are served only when `accessMode = 'transparent'`.
  - The per-person split is served only to `teams.owner_id`.
  - Admin gets no bypass.
- **Repository identity.**
  - No secret table stores a `repo_id`. A transcript's repos are resolved through the existing
    `log_repositories` link at read time, so a transcript linked to two repos shows in both, and a
    `RepoBackfillService` merge needs no extra handling.
  - The per-repo setting is keyed by `(user_id, repo_url)`, the natural key of a `repositories`
    row, so it survives a merge.
  - A transcript linked to several repos uses the union of their secret-file lists.
  - "The same repo across people" means the same `repo_url` inside a team, as
    `teamMemberRepoRowsSelect` already does.
- **Other people's occurrences of my secret.** The report's `others: {people, sessions}` counts
  findings with the same fingerprint in sessions of other users who meet two conditions:
  - they are current members of a team (any access mode) that has this repo's `repo_url` among its
    team repos;
  - the viewer is also a current member of that team.

  With no shared team the count is 0. These are counts only, never details. Cross-repo matches are
  not counted.
- **Accepted risk (requirements Common sense).** Transparent-team members can already read raw
  session Logs, so FR-14's "aggregates only" limits the findings feature, not the transcript. This
  plan does not change Logs access.

**Secret-file setting**

- Lives in its own table `repo_secret_files`, like monitored tools, not inside `RepoConfigJson`,
  because a settings PUT replaces `RepoConfigJson` whole.
- No row means "default": the `Read(...)` globs from `denyReadRules` (all three sources) in the
  newest `harness_snapshots` body of the repo owner's own sessions of this repo that has the field.
  The repo row and its sessions belong to one user, so personal entries never cross users.
- **Viewer projection.** `projectHarnessSnapshotForViewer` drops the `user` and `local`
  `denyReadRules` entries for a non-owner viewer, as it already strips other personal snapshot
  parts.

**Client**

- **Session tab placement.** `secrets` is a new session tab id. In `SESSION_TABS` and the registry
  it sits last in the effects group, and is visible only to the session owner.
  - `lensRow` gets a "secrets placement" input (`open` | `clean` | `pending`).
  - When the tab is visible, it is in the row for every lens: right after `summary` (or first if
    the lens has no `summary`) when `open`, and last otherwise. It is never in More.
  - The red dot reuses the `SessionTabDecorations` mechanism of `toolsFailure`.
- **Repo and settings tabs.** Repo main tab `secrets` (between OTEL and Settings) and settings tab
  `secret-files` (between Session Attributes and Budgets) are added to `tab-ids.ts`. They load
  lazily through existing lazy-group barrels.
- **Team › Settings.** The tab becomes visible to every team member. Budgets keeps its existing
  `canSeeOtel` gate inside the tab. The new Secret patterns section is read-only for non-owners.
- **Join warning.** The transparent-team join warning is one more bullet in
  `DISCLOSURE_TRANSPARENT_BULLETS`, shown by the existing `TeamDisclosureModal`.
- **Logs markers.** Logs line markers and the red MCP card take their data from
  `GET /sessions/:sessionId/secrets` (findings carry `messageId`, `line` and `toolUseId`). The Logs
  payload is unchanged.

**Internal contracts between chunks**

- `detectSecrets(fields: ScanField[], ctx: DetectContext): Detection[]` and
  `extractFields(line: unknown, lineIndex: number, openToolUses: OpenToolUseMap): { fields: ScanField[]; openToolUses: OpenToolUseMap }`:
  - `ScanField = { text, source, toolName?, mcpServer?, toolUseId?, messageId?, filePath?, command? }`;
  - `Detection = { ruleId, category, severity, source, range, mask, secretId, fingerprint, location, filePath? }`.
  - `DetectContext` carries the team patterns, the secret-file globs and the HMAC key.
- `detectKeyFiles(gitStatusText: string): { path, status, looksLike }[]`.
- `validateTeamPattern({ regex, examplesMatch, examplesNoMatch }): { ok, error?, results[] }`.
  It runs the safety check plus the examples, and returns masks only.
- `SECRET_RULE_SET_VERSION`: an integer constant in `server/src/secrets/`, starting at 1.
- Category values: `preset`, `precise`, `private-key`, `context`, `keyword`, `team`, `key-file`,
  `secret-file-read`.
- Source values: per FR-5.
- Severity values: `critical`, `high`, `medium`, `low`, `info`.

## External surface

### API

All routes are under `/api/v1`, use cookie session or API key auth as the neighbouring routes do,
and answer 404 (never 403) to a caller with no access. All are new, so they are backward
compatible.

| Method + path | Request | Response | Access |
|---|---|---|---|
| `GET /repositories/:repoId/secrets/report` | `?teamId=` (optional, as other repo routes) | `{ scan: { ruleSetVersion, scannedSessions, totalSessions, pendingSessions }, tiles: { critical, sentIntoTool, outOfTool, keyword, info }, secrets: [{ secretId, ruleId, category, severity, mask, origin: { source, sessionId, line, at }, sources: string[], occurrences: [{ findingKey, sessionId, logId, line, messageId, toolUseId, toolName, mcpServer, source, severity, location, at, ok }], others: { people, sessions } }], okCount }`. Occurrences only from the viewer's own sessions. | repo access (`assertRepoAccess`) |
| `GET /repositories/:repoId/secrets/key-files` | — | `{ sessionsWithGitStatus, totalSessions, patterns: string[], files: [{ path, status, looksLike, firstSeen: { sessionId, at }, stillInGitIn: { sessionId, at }, sessions, ok }] }`, own sessions only | repo access |
| `GET /repositories/:repoId/secrets/ok-marks` | — | `[{ id, scope: 'finding'\|'secret'\|'file', ruleId, mask, filePath, sessions, createdAt }]`, the caller's marks | repo access |
| `POST /repositories/:repoId/secrets/ok-marks` | `{ scope, findingKey? \| secretId? \| filePath? }` (exactly one, matching the scope) | `201 { id }`; 404 if the finding, secret or path is not in the caller's own sessions | repo access, own findings only |
| `DELETE /repositories/:repoId/secrets/ok-marks/:markId` | — | `204`; 404 if the mark is not the caller's | repo access |
| `GET /repositories/:repoId/secret-files` | — | `{ patterns: string[], source: 'custom'\|'deny-rules'\|'none', fromSessionId?, hookVersion? }` | repo access |
| `PUT /repositories/:repoId/secret-files` | `{ patterns: string[] }` (Claude Code `Read(...)` glob syntax, ≤ 200 entries, each ≤ 500 chars) | `200` same shape as GET | same permission as the existing repo Settings PUT |
| `DELETE /repositories/:repoId/secret-files` | — | `204`, resets to the default | same as PUT |
| `GET /sessions/:sessionId/secrets` | — | `{ status: 'scanned'\|'pending', ruleSetVersion, openCount, okCount, findings: [ occurrence shape + secretId, ruleId, category, mask ] }` | session owner only |
| `GET /teams/:teamId/secrets/aggregates` | — | `{ rows: [{ ruleId, source, findings, distinctSecrets, markedOk, people }], perPerson?: [{ userId, displayName, findings, distinctSecrets, markedOk }] }`. `perPerson` is present only for the team owner. 404 when the team is not `transparent`, the caller is not a current member, or the caller is an admin who is not a member. | current team members |
| `GET /teams/:teamId/secret-patterns` | — | `{ version, rescan: { done, total }, patterns: [{ id, name, regex, severity, examplesMatch, examplesNoMatch, disabledReason, updatedAt }] }` | current team members (read-only) |
| `POST /teams/:teamId/secret-patterns` | `{ name, regex, severity, examplesMatch: string[] (≥ 1), examplesNoMatch?: string[] }` | `201 { id, version }`; `400 { error, results }` when the safety check or an example fails | team owner |
| `PUT /teams/:teamId/secret-patterns/:patternId` | same body as POST (clears `disabledReason`) | `200 { id, version }` / `400` as POST | team owner |
| `DELETE /teams/:teamId/secret-patterns/:patternId` | — | `204`, bumps version | team owner |
| `POST /teams/:teamId/secret-patterns/test` | same body as POST | `{ ok, error?, results: [{ example, expected, matched, mask }] }`. A dry run that saves nothing. | team owner |

**Literal segments before parametric ones.** `secret-patterns/test` is declared before
`:patternId`. `secrets/report`, `secrets/key-files` and `secrets/ok-marks` are literal.

### DB

Six new tables, written by hand in one migration with `COMMENT ON` for each table and column, and
`db_state.sql` regenerated. No existing table or row is changed, and no backfill transforms data.
The scan backfill only inserts `secret_scan_state` rows.

`secret_scan_state` — one row per `claude` / `claude-subagent` `logs` row:

| Column | Type | Null / default | Notes |
|---|---|---|---|
| `log_id` | integer | PK | FK `logs.id` ON DELETE CASCADE |
| `session_id` | integer | not null | FK `sessions.id` ON DELETE CASCADE |
| `pending` | boolean | not null, default `true` | |
| `config_key` | varchar(64) | null | null = never scanned |
| `scanned_body_rev` | bigint | null | `logs.body_rev` at the last scan |
| `rule_set_version` | integer | null | |
| `fp_key_id` | varchar(16) | null | |
| `lines_scanned` | integer | not null, default 0 | |
| `open_tool_uses` | jsonb | not null, default `'{}'` | |
| `has_git_status` | boolean | not null, default false | |
| `lease_until` | timestamptz | null | |
| `attempts` | integer | not null, default 0 | |
| `last_error` | text | null | error class only, never a value |
| `scanned_at` | timestamptz | null | |

Indexes: partial `(lease_until) WHERE pending`, and `(session_id)`.

`secret_findings`:

| Column | Type | Null / default | Notes |
|---|---|---|---|
| `id` | bigserial | PK | |
| `log_id` | integer | not null | FK CASCADE |
| `session_id` | integer | not null | FK CASCADE |
| `user_id` | integer | not null | session owner |
| `occurrence_key` | varchar(64) | not null | |
| `rule_id` | varchar(120) | not null | |
| `category` | varchar(24) | not null | |
| `severity` | varchar(12) | not null | |
| `source` | varchar(40) | not null | |
| `tool_name` | text | null | |
| `mcp_server` | text | null | |
| `tool_use_id` | varchar(120) | null | |
| `message_id` | varchar(120) | null | |
| `sub_agent_id` | varchar(120) | null | |
| `line` | integer | not null | |
| `occurred_at` | timestamptz | null | |
| `location` | text | null | value replaced by a placeholder |
| `file_path` | text | null | |
| `mask` | varchar(120) | not null | |
| `fingerprint` | char(64) | null | null for key-file / secret-file-read |
| `team_pattern_id` | integer | null | FK `team_secret_patterns.id` ON DELETE SET NULL |
| `created_at` | timestamptz | not null, default `now()` | |

Indexes: `(log_id)` (covered by the unique key), `(fingerprint)`, `(session_id)`, `(user_id)`,
and unique `(log_id, occurrence_key)`. The repo comes from `log_repositories` at read time, and the
cross-user link goes through `fingerprint` + `repo_url` (Architecture decisions).

**Fingerprint key.** A new row `name = 'secret_fp_key'` in the existing `server_secrets` table
(no schema change). It is created on first use. The `occurrence_key` and `finding` marks do not
depend on it.

`secret_ok_marks`:

| Column | Type | Null / default | Notes |
|---|---|---|---|
| `id` | serial | PK | |
| `user_id` | integer | not null | FK CASCADE |
| `scope` | varchar(8) | not null | CHECK in (`finding`, `secret`, `file`) |
| `occurrence_key` | varchar(64) | null | |
| `fingerprint` | char(64) | null | |
| `repo_url` | text | null | set only with `file_path` |
| `file_path` | text | null | |
| `sources` | text[] | null | |
| `created_at` | timestamptz | not null, default `now()` | |

A CHECK makes exactly one target non-null, matching `scope` (`file` = `repo_url` + `file_path`).
Index `(user_id)`.

`repo_secret_files`:

| Column | Type | Null / default | Notes |
|---|---|---|---|
| `user_id` | integer | PK part | FK `users` CASCADE |
| `repo_url` | text | PK part | the `repositories` natural key, so a repo merge keeps it |
| `patterns` | text[] | not null | |
| `updated_by` | integer | null | FK `users` SET NULL |
| `updated_at` | timestamptz | not null, default `now()` | |

`team_secret_patterns`:

| Column | Type | Null / default | Notes |
|---|---|---|---|
| `id` | serial | PK | |
| `team_id` | integer | not null | FK CASCADE |
| `name` | varchar(120) | not null | |
| `regex` | text | not null | ≤ 1000 chars |
| `severity` | varchar(12) | not null | |
| `examples_match` | text[] | not null | |
| `examples_no_match` | text[] | not null, default `'{}'` | |
| `disabled_reason` | varchar(40) | null | |
| `created_by` | integer | null | FK `users` SET NULL |
| `updated_at` | timestamptz | not null, default `now()` | |

Unique `(team_id, name)`. The examples are stored as the owner typed them and shown to members; the
page says to use made-up values (owner-supplied documentation, not scanned transcript data).

`team_secret_pattern_versions`:

| Column | Type | Null / default | Notes |
|---|---|---|---|
| `team_id` | integer | PK | FK CASCADE |
| `version` | integer | not null, default 0 | |

The version cannot be derived from `team_secret_patterns`, because a deleted pattern leaves no row
to count, and no existing `teams` column may change ("new tables only"). Hence this one-row-per-team
counter.

**Purge and export.** `SessionsService.purgeSessionChildData` (soft delete) deletes
`secret_findings` and `secret_scan_state` of the session. Hard delete cascades. Session
export/import does not carry findings: an imported session has no state row and is scanned.

### Other

- **Hook → server published interface (harness snapshot).**
  - New optional top-level field
    `denyReadRules: { rule: string; source: 'user' | 'project' | 'local' }[]`.
    - `rule` is the raw `Read(...)` entry of `permissions.deny`.
    - The entries come from the user, project and local settings files the hook already reads, in
      that order, de-duplicated per source.
    - The field is absent when no file has such a rule.
  - It joins the `computeSnapshotId` hashed form only when non-empty, so ids of snapshots without
    it stay stable.
  - `toMetadataOnlyUpload` keeps only the `project` entries, because user and local entries are
    personal and may hold absolute local paths (the FR-23 precedent).
  - Server side, the viewer projection drops `user` / `local` entries for non-owners, and the repo
    default uses the owner's own entries.
  - Backward compatible both ways:
    - an older hook sends none, and the setting page says why;
    - an older server stores the body as sent and ignores the field;
    - a newer server reads it only when present.
  - Hook version 3.5.1 → 3.6.0, with the installer and the dogfooded copy refreshed.
- **New dependencies (server):** `@secretlint/core` 14.1.0 and
  `@secretlint/secretlint-rule-preset-recommend` 13.1.0, exact pins. The server jest
  `transformIgnorePatterns` exception is extended to `@secretlint`, `@textlint`,
  `structured-source` and `boundary`. secretlint is listed on the `third-party-components` user-docs
  page (MIT).
- **Network.** The scan makes no outbound call. secretlint runs in-process with an in-memory source.
- **Env vars.** Two new optional ones, with commented lines in `release-template/.env.example`,
  following the `TOOL_USAGE_REBUILD_INTERVAL_MS` / `_BATCH` precedent:
  - `SECRET_SCAN_INTERVAL_MS` (default 30000): how often the drain polls when nothing nudged it;
  - `SECRET_SCAN_BATCH` (default 20): transcripts per drain pass.

  Absent means the default, so this is backward compatible.
- **Config keys / CLI flags:** none. The fingerprint key lives in `server_secrets` and is not
  configurable. Backup/restore of the DB carries it.
- **Team events.** Joining or leaving a team, adding a repo to a team or removing one, and editing
  team patterns now also mark transcripts for re-scan. These are server-internal side effects; no
  team route changes its contract.
- **Client URLs.**
  - New tab ids: repo main `secrets` (`?tab=secrets` with sub-tab param `stab=findings|ok|key-files`),
    settings `secret-files`, session `secrets`.
  - Existing tab URLs are unchanged.
  - The session tab id is the same whatever its position (FR-17b).
- **In-app help:** new page `user-docs/secret-audit.md` with a `nav.json` entry. A new bullet in the
  transparent-team join disclosure.
- **Exports:** findings are derived and not exported.

## Test coverage plan

- **Algorithm (new doc + rows, owner decision).**
  - `docs/knowledgebase/algorithms/secret-detection.md` + `docs/algorithm-examples/secret-detection.json`,
    run by a new `server/src/secrets/secret-detection.algo.spec.ts`.
  - Rows cover:
    - every preset / Group 0–3 rule and private-key case (AC-2, AC-2a);
    - the placeholder and doc-example filters;
    - the most-specific-rule merge;
    - source attribution and severity per line shape (AC-3, AC-4), including append attribution
      through `open_tool_uses`;
    - mask and secretId;
    - key-file detection from the three git-status sources (AC-7);
    - team pattern validation and the safety check (AC-2b). The timeout path is timing-based, so
      it is checked in the scenario, not in rows.
  - Secret-looking values are stored as arrays of parts.
- **Algorithm (extend).**
  - `harness-snapshot.json` rows: `denyReadRules` collected from the three files, and an id that is
    unchanged when the field is empty (AC-9). Hook table test.
  - `session-lens-row.json` rows: Secrets second when `open`, last when `clean` / `pending`, and
    absent when not visible (AC-12a).
- **API contract.** A new registry family `server/test/contract/registry/f27-secret-audit.ts` with
  one row per route in External surface, plus world-v1 fixture rows (findings, marks, a team
  pattern) where a row needs data.
- **Scenario (new, owner decision).** `tests/scenarios/secrets/s-secrets-01.spec.ts`. It uploads
  fixture sessions through the real hook path, with values generated at runtime, and walks AC-5 to
  AC-13:
  - no value in DB / API / server log;
  - linking across two users;
  - session tab second with a dot vs last;
  - the red MCP card;
  - a team pattern and its re-scan, and a catastrophic pattern that passes the save check (e.g.
    `(a|aa)*b`) ending up disabled with the time-limit reason;
  - the `others` count, shown only when both users share a team that has the repo;
  - both OK actions, the file OK and undo;
  - transparent / restricted / admin / non-member views;
  - the join warning;
  - the deny-rules default vs an older hook;
  - append scan;
  - delete session.

  The new tab ids get rows in `tests/scenarios/tours/screen-registry.ts` (tour-10 meta-check).
- No unit, component or integration tests.

## Visual/UX notes

- Follow the 10 wireframes in `wireframes/`.
- One deviation: the report header shows "Rule set vN · scanned X / Y sessions · N pending". The
  "backfill paused (CPU)" text is dropped, because the governor's pause state is per worker and in
  memory, so another worker's answer would be wrong.
- The session tab bar follows the current lens model, not the older grouped bar drawn in the
  session-tab wireframe. Secrets always shows in the row for the owner: second with a red dot, or
  last.
- The Secrets tab states:
  - open findings: a table with rule, source, mask, line link to Logs, both OK actions and "Delete
    session…";
  - clean: "✓ No leaks found", plus "N marked OK ↗" when there are marks, and "Scanned with rule set
    vN";
  - pending: "⏳ Not scanned yet".
- An `into:mcp` call card in Logs and its row in the Secrets tab are red, with the server and tool
  named, the mask only, and an explanation per FR-17c. Once it is marked OK, it is grey with an OK
  chip.
- Every mask, path and command is shown repo-relative. No local absolute paths.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Detection rules engine | 6 | first; pure, no DB |
| 2 | Transcript attribution, key files, team-pattern runner | 5 | extends chunk 1's algorithm and rows |
| 3 | Hook deny-rules field | 5 | independent of 1–2; contract in External surface |
| 4 | DB schema and purge | 4 | tables per External surface › DB |
| 5 | Scan job | 6 | needs 1, 2 and 4 |
| 6 | Secret audit API | 6 | needs 4 and 5 |
| 7 | Repo Secrets UI, settings and team UI | 6 | needs 6 |
| 8 | Session Secrets tab, Logs markers, MCP card | 5 | needs 6 |
| 9 | Help page, scenario and tours | 5 | last; needs everything |

### Chunk 1 — Detection rules engine
The pure engine finds every rule of FR-2 / FR-2a in text and returns detections with mask and
fingerprint, never the value.
Where: new `server/src/secrets/` (detection part), server `package.json` + jest config,
`docs/knowledgebase/algorithms/`, `docs/algorithm-examples/`.
- [ ] `@secretlint/core` 14.1.0 and the preset 13.1.0 are exact-pinned server dependencies; the jest `transformIgnorePatterns` exception covers the secretlint tree; `npm run build` produces a working `ncc` bundle.
- [ ] `detectSecrets` (per Architecture decisions) covers the preset with `enableIDScanRule`, every Group 0–3 rule of `secret-rules.md` and FR-2a private keys. Shapes marked **verify** are checked against provider docs before the rule ships, and the check is recorded in the algorithm doc.
- [ ] The placeholder and doc-example filters apply, and a value matched by several rules yields one detection under the most specific rule.
- [ ] Only `ruleId` / `messageId` / `range` are read from secretlint; no secret value reaches a return value, log line or thrown error.
- [ ] `secret-detection.md` (OKF, `type: "Algorithm"`) and `secret-detection.json` exist, with match and non-match rows for every rule stored as part-arrays; the doc is listed in `algorithms/README.md` and `docs/knowledgebase/index.md`; the `*.algo.spec.ts` table test passes.
- [ ] Mask, `secretId` and the HMAC fingerprint (keyed by the `secret_fp_key` row) follow Architecture decisions, and there are rows for a value under 12 chars and for a private key.

### Chunk 2 — Transcript attribution, key files, team-pattern runner
A stored transcript line becomes attributed fields, key files come out of git status, and team
patterns are validated and run safely.
Where: `server/src/secrets/` (extraction, key-file and team-pattern parts), the same algorithm doc
and rows file.
- [ ] `extractFields` labels every field per FR-5, skips the local `toolUseResult` duplicate, and resolves `tool_result` sources through the `OpenToolUseMap`, including results whose `tool_use` came in an earlier append.
- [ ] Severity follows FR-6 (Group 3 one level lower, `ENCRYPTED PRIVATE KEY` one level lower); a file read with no secret is no finding, and a path on the secret-file list yields an `info` `secret-file-read` finding.
- [ ] `detectKeyFiles` reads all three git-status sources per Architecture decisions and flags only the FR-9 names with status `A` / `M` / `AM` / `R`.
- [ ] `validateTeamPattern` rejects nested quantifiers and backreferences, runs the examples, and returns masks only; team patterns run in a `vm` context with the 50 ms per-transcript limit and report a timeout.
- [ ] Rows cover AC-3 (the prompt → `into:shell` → `out-of:file-read` → `into:mcp` chain with severities), AC-4, AC-7, the AC-2b save checks and an append-attribution case, and the table test passes.

### Chunk 3 — Hook deny-rules field
New hooks report the `permissions.deny` `Read(...)` rules in the harness snapshot.
Where: `hook/` (harness snapshot + settings reading), the installer package, the dogfooded copy
under `.artisyn/marketplace/plugins/log-hub-hooks/`, the hook docs.
- [ ] The snapshot carries `denyReadRules` with per-entry `source` per External surface › Other, read from the three settings files with the existing fail-open reader; a missing or broken file adds nothing; a metadata-only upload keeps only `project` entries.
- [ ] `computeSnapshotId` appends the field only when non-empty, and `harness-snapshot.json` rows prove an unchanged id without it.
- [ ] The hook version is 3.6.0; `npm run build:hooks-installer` has been run and the dogfooded install refreshed per `.claude/rules/hook.md`.
- [ ] The install instructions are updated (`update-install-instructions` skill) and the hook algorithm tests pass.
- [ ] The hook KB article / `harness-snapshot.md` documents the field and its backward compatibility.

### Chunk 4 — DB schema and purge
The six tables exist and session deletion removes findings.
Where: `server/src/database/schema/`, `server/drizzle/` migrations, `sessions.service.ts` purge,
`docs/knowledgebase/db_state.sql` and `db-tables.md`.
- [ ] A hand-written migration creates the tables, constraints and indexes exactly per External surface › DB, with `COMMENT ON` for every table and column, and applies on a clean DB.
- [ ] The drizzle schema matches the migration, and `db_state.sql` is regenerated (`db-state-update` skill).
- [ ] `purgeSessionChildData` deletes `secret_findings` and `secret_scan_state` of the session; hard delete cascades.
- [ ] `db-tables.md` lists the new tables, the scan-state / config-key pattern, and that findings are derived and not exported.

### Chunk 5 — Scan job
Transcripts are scanned in the background after ingest, incrementally on append, re-scanned when
their config key changes, and backfilled under the governor.
Where: `server/src/secrets/` (scan service, module wiring), the `LogsService` post-commit nudge
(the in-transaction mark in upsert + import), `release-template/.env.example`, the KB.
- [ ] `SecretScanService` drains pending `secret_scan_state` rows with `admit()` → `SKIP LOCKED` claim with lease → one body at a time → findings and state (incl. `scanned_body_rev`) in one transaction → `reportIdle()`; a failing row is retried and never dropped; interval and batch come from `SECRET_SCAN_INTERVAL_MS` / `SECRET_SCAN_BATCH` per External surface.
- [ ] Ingest and import mark `claude` / `claude-subagent` transcripts pending inside the ingest transaction (`lines_scanned = 0` unless the upload was an append) and nudge the service after commit; nothing is scanned on the request path.
- [ ] An append scans only lines from `lines_scanned`, and a `config_key` change (rule-set version, fingerprint key id, team pattern versions, secret-file lists of the linked repos) triggers a full delete-then-insert re-scan.
- [ ] The backfill runs as the drain's first passes under `admit()` (not in `initializeDatabase()`), creating or marking pending, in batches, the transcripts with no state, a stale `rule_set_version` / `fp_key_id`, or `logs.body_rev IS DISTINCT FROM scanned_body_rev`; the invalidation helper is called on every event listed in Architecture decisions (pattern changes, timeout-disable, member join/leave, team repo add/remove, secret-file setting change).
- [ ] No outbound network request and no secret value in any log line (the error text stored in `last_error` is the error class only); the `secret_fp_key` row is created on first use and kept across restarts.
- [ ] A new KB article `docs/knowledgebase/secret-audit.md` (OKF) describes the module, job and data flow, and is listed in `index.md`.

### Chunk 6 — Secret audit API
Every route in External surface › API works with the stated access rules.
Where: `server/src/secrets/` controllers and read services, `server/test/contract/registry/` +
world-v1 fixture, `server-endpoint-map.md`.
- [ ] Repo report, key-files, OK-marks (list / add / undo) and session secrets routes return the shapes in External surface; details come only from the caller's own sessions; `others` counts follow the shared-team / `repo_url` rule in Architecture decisions.
- [ ] OK status is computed per Architecture decisions: a `secret` mark covers future occurrences in the same sources, and a new source re-opens it.
- [ ] The secret-files GET / PUT / DELETE serve a custom list, or the default from the owner's newest `denyReadRules`, with `source` telling which; `projectHarnessSnapshotForViewer` drops `user` / `local` `denyReadRules` entries for non-owners.
- [ ] Team aggregates serve current members of `transparent` teams only, `perPerson` only to the team owner, and 404 for restricted / admin / non-member.
- [ ] Team pattern routes: members read; owner create / update / delete / test; a failing safety check or example answers 400 with results; a change bumps the version.
- [ ] Every route has a row in `f27-secret-audit.ts`, the contract suite passes, and `server-endpoint-map.md` lists the routes.

### Chunk 7 — Repo Secrets UI, settings and team UI
Owners see the repo audit report, edit the secret-file list, and teams manage patterns and see
aggregates.
Where: `client/src/viewer/` — `tab-ids.ts`, `pages/repository/` (new Secrets tab, settings
section), `pages/teams/TeamDetailPage.tsx` and the team components, `lib/access-mode-copy.ts`,
`api.ts`, `models/`.
- [ ] Repo main tab `secrets` (between OTEL and Settings) has Findings / Marked OK / Key files sub-tabs kept in the URL, matching the report, marked-ok and key-files wireframes, with Open ↗ to the Logs line, both OK actions, "OK, this file always", undo, and "Delete session…" through the existing confirm flow.
- [ ] Open findings show the OK count with a link to Marked OK; nothing marked OK is hidden without a count.
- [ ] Settings tab `secret-files` (between Session Attributes and Budgets) shows the default-from-deny-rules and no-rules states, and supports Edit list and Reset to default.
- [ ] Team › Settings is visible to all members, with Budgets still gated; the Secret patterns section has templates, the test-on-save result with masks, a disabled reason and the re-scan progress, and is read-only for non-owners.
- [ ] The team view shows member aggregates, and the per-person table for the team owner, in transparent mode only; the join disclosure has the secret-findings bullet for transparent teams only.
- [ ] New tabs load lazily through existing lazy groups, and client lint, typecheck and build pass.

### Chunk 8 — Session Secrets tab, Logs markers, MCP card
The session owner sees findings in the session, at their Logs line and on the MCP call card.
Where: `client/src/viewer/` — `tab-ids.ts`, `pages/repository/session-lenses.ts`,
`SessionDetailPane.tsx` / `SessionTabTrigger.tsx`, `session-log/` incl. `ToolCallView`.
- [ ] Session tab `secrets` is visible to the owner only; `lensRow` places it per Architecture decisions, with a red dot when `open`; `session-lens-row.json` rows cover open, clean, pending and not visible.
- [ ] The tab shows the open, clean ("No leaks found", "N marked OK ↗", rule-set version) and pending states per Visual/UX notes, with both OK actions and "Delete session…".
- [ ] The Logs view shows a findings strip with prev/next and a marker with the mask chip on each finding's line, grey once OK; a line link from the Secrets tab or report opens that line.
- [ ] An `into:mcp` tool call card is red with the server, tool and mask and the FR-17c explanation, grey with an OK chip once marked OK.
- [ ] Client lint, typecheck, the client algorithm test and build pass.

### Chunk 9 — Help page, scenario and tours
The feature is documented offline and verified end to end.
Where: `user-docs/`, `tests/scenarios/secrets/`, `tests/scenarios/tours/screen-registry.ts`,
`tests/scenarios/helpers/`.
- [ ] `user-docs/secret-audit.md` with a `nav.json` entry explains sources, severities, OK scopes, the key-file limits, team patterns and removal by session delete; `third-party-components` lists secretlint (MIT); the "All views" page lists the new tabs.
- [ ] `s-secrets-01.spec.ts` uploads runtime-generated fixture sessions through the real hook path and checks AC-5 to AC-13 as listed in Test coverage plan.
- [ ] No fixture or rows file holds a literal key: the gitleaks pre-commit scan passes with no new `.gitleaks.toml` allowlist entry.
- [ ] `screen-registry.ts` has rows for repo `secrets`, settings `secret-files` and session `secrets`, and tour-10 passes.
- [ ] The scenario passes on the dev stand in the modes it declares.
