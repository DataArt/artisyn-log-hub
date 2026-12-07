---
type: "Architecture Guide"
title: "Secret Audit"
description: "How Log Hub scans claude / claude-subagent transcripts for leaked secrets in the background: the server/src/secrets module, the scan-state table, the ingest and import mark, SecretScanService (claim, lease, full vs append scan, retries, backfill), the config key and the events that invalidate it, the fingerprint key, privacy rules and env vars."
tags:
  - secrets
  - security
  - background-jobs
  - ingest
generated: { by: "claude:implement-deep", at: "2026-12-07T12:00:00+04:00" }
---

# Secret Audit

The secret audit finds secrets (API keys, tokens, private keys, team-defined patterns, key files
in `git status`) in stored `claude` / `claude-subagent` transcripts and records **findings**: a
mask and an HMAC fingerprint, never the value. Detection itself is a pure algorithm, documented
with its rows in [algorithms/secret-detection.md](algorithms/secret-detection.md). This article
covers everything around it: the background job, its data flow and its triggers. Table details:
[db-tables.md › Secret audit](db-tables.md#secret-audit).

## Module layout (`server/src/secrets/`)

| File | Role |
|---|---|
| `secret-detection.ts`, `secret-rules.ts`, `private-keys.ts`, `secret-mask.ts`, `team-patterns.ts`, `key-files.ts`, `transcript-fields.ts`, `secret-file-globs.ts`, `secret-types.ts` | The pure engine (algorithm doc). `SECRET_RULE_SET_VERSION` lives in `secret-types.ts`. |
| `secret-fp-key.ts` | `resolveSecretFpKey`: the `server_secrets` row `secret_fp_key` (32 random bytes, created on first use with `ON CONFLICT DO NOTHING`, kept across restarts, no env override) and its 16-hex `keyId`. |
| `secret-scan-findings.ts` | `scanTranscriptLines`: lines → `extractFields` → `detectSecrets` + `detectKeyFiles` → `secret_findings` insert rows. |
| `secret-scan-config.ts` | `loadTranscriptScanConfig` (repos, secret-file globs, team patterns of one transcript) and `computeScanConfigKey`. |
| `secret-file-settings.ts` | `resolveRepoSecretFiles`: a repo's secret-file list (`custom` row, else the owner's newest `denyReadRules`, else `none`). Shared with the secret-files routes. |
| `secret-scan-state.sql.ts` | Writes made outside the job: the ingest mark, the tree / session marks and the invalidation helpers, plus `bumpTeamSecretPatternVersion`. |
| `secret-scan.service.ts` | `SecretScanService`, the drain. |
| `secret-scan.module.ts` | `SecretScanModule` (`@Global`), so ingest and team code inject the service without imports. |
| `secret-audit.controller.ts`, `secret-audit.module.ts` | The API (`SecretAuditModule`): repository, session and team controllers. |
| `secret-audit.service.ts` | Report, key files, OK marks, secret-file setting, session findings. |
| `secret-team.service.ts` | Team aggregates and team patterns (CRUD, dry-run test). |
| `secret-pattern-owner.guard.ts` | Owner-only guard of the pattern writes: a member who is not the owner gets 404, never 403. |
| `secret-audit.sql.ts`, `secret-audit-rows.ts`, `secret-audit.types.ts` | Shared read SQL (own trees, team trees, the OK test), row grouping, response shapes. |

## Data flow

```
upload / import ──(ingest tx)──► logs.body written
                    └─► secret_scan_state: pending = true, lease cleared,
                        lines_scanned = 0 (full replace) or kept (append)
         after commit ──► SecretScanService.notify()

SecretScanService.drain()
  1. backfill passes (first drains after start only)
  2. admit() → claim batch (SKIP LOCKED + lease) → per transcript:
       load config → config_key → full or append read of the body
       → scanTranscriptLines → tx: lease still ours? delete (full) + insert findings,
         state (pending = false, config_key, scanned_body_rev, lines_scanned, …)
  3. empty claim → governor.reportIdle()

reads (report / session / team routes) ──► secret_findings, secret_ok_marks, secret_scan_state
                                          (never logs.body)
```

Nothing is scanned on the request path: ingest pays one `INSERT … ON CONFLICT` per transcript.

## The scan job (`SecretScanService`)

Same shape as `ToolUsageRebuildService`: a `SchedulerRegistry` interval
(`SECRET_SCAN_INTERVAL_MS`, default 30 000) plus `notify()`, the post-commit nudge; a nudge during
a drain schedules one more drain. The first drain starts at module init (it never blocks start-up).

- **Backfill** — the first passes of the process, each under `RebuildGovernor.admit()`, not in
  `initializeDatabase()`. A pass takes the next `SECRET_SCAN_BATCH × 50` transcript `logs` ids
  (an in-memory cursor) and, for that id range: inserts state rows that are missing (live
  sessions only); marks pending the non-pending rows scanned with another `rule_set_version` or
  `fp_key_id`; marks pending, with `lines_scanned = 0`, the non-pending rows whose
  `logs.body_rev IS DISTINCT FROM scanned_body_rev` (a body written by a path other than ingest;
  note a legacy row whose `body_rev` the gzip builder fills in later is re-scanned once). Every
  worker runs it; it is idempotent.
- **Claim** — `UPDATE … SET lease_until = now() + 600 s WHERE log_id IN (SELECT … WHERE pending
  AND (lease_until IS NULL OR lease_until < now()) … FOR UPDATE SKIP LOCKED)`, up to
  `SECRET_SCAN_BATCH` (default 20) rows. The returned `lease_until` is the claim token.
- **One transcript at a time.** The config is loaded first (below). A **full** scan runs when the
  stored `config_key` differs, `lines_scanned = 0`, or the body has fewer elements than
  `lines_scanned`; it reads the whole body. Otherwise an **append** scan reads only the elements
  after `lines_scanned` (`jsonb_array_elements … WITH ORDINALITY`) and resumes attribution from the
  stored `open_tool_uses`. Body and `body_rev` come from one statement.
- **Write** — one transaction: `SELECT … FOR UPDATE` of the state row **with the claimed lease**.
  If the lease is gone (an ingest or an invalidation cleared it during the scan) the result is
  dropped and the row, still pending, is claimed again. Otherwise: a full scan deletes the
  transcript's findings, findings are inserted in chunks (`ON CONFLICT (log_id, occurrence_key)
  DO NOTHING`), and the state gets `pending = false`, `config_key`, `scanned_body_rev`,
  `rule_set_version`, `fp_key_id`, `lines_scanned`, `open_tool_uses`, `has_git_status` (sticky
  across appends), `attempts = 0`, `scanned_at`.
- **Failure** — the row stays pending, `attempts + 1`, `last_error` = the error **class** only, and
  `lease_until = now() + backoff` (30 s doubling, capped at 6 h). Retried forever, never dropped.
- **Passes** repeat while a claim returns a full batch; an empty claim calls `reportIdle()`.

### Findings written

- One row per detection: `occurrence_key` = sha256 of `log id | line | field index in the line |
  rule id | range start` — no secret-derived part, and the same for a line whether it was reached
  by a full or an append scan. `line` is the index in `logs.body`. `sub_agent_id` is the session
  id of a `claude-subagent` transcript. `user_id` is `logs.user_id` (the owner).
- Key files (FR-9): `rule_id = 'key-file'`, `category = 'key-file'`, severity `high`, `mask` =
  what the name looks like, `file_path` = the path, `location` = the git status letters
  (`A` / `M` / `AM` / `R`), no fingerprint; occurrence key over `log id | line | key-file | path`.
- Team pattern hits carry `team_pattern_id`. A pattern that hits its 50 ms time limit is set
  `disabled_reason = 'time-limit'` in the write transaction, its team version is bumped and the
  team's transcripts (this one included) are invalidated.

## Config key and invalidation

`config_key` = sha256 of `{ rule-set version, fingerprint key id, [teamId, version] of the
applicable teams, sorted secret-file globs }`.

- **Repos of a transcript**: the `log_repositories` links of the artisyn log of its own session or
  of its tree's top session.
- **Secret-file globs**: the union of those repos' lists (`resolveRepoSecretFiles`).
- **Applicable teams**: teams that have one of those repo URLs, whose current members include the
  transcript's owner, and whose `team_secret_pattern_versions.version > 0`. Only their enabled
  patterns run. A team that never had a pattern contributes nothing, so its membership and repo
  changes mark nothing.

The rule-set version and key id are compared set-based by the backfill; the other inputs are
pushed by events. Every helper is one `UPDATE secret_scan_state SET pending = true,
lease_until = NULL` over the transcripts of the session trees linked to the matching repos:

| Event | Helper (`SecretScanService` method / function) | Called from |
|---|---|---|
| team pattern create / update / delete | `bumpTeamSecretPatternVersion` + `invalidateTeam` | team pattern routes |
| pattern disabled by the time limit | same, in the scan's write tx | `SecretScanService` |
| team deleted | `invalidateTeam` (before the delete) | `TeamsService.deleteTeam`, account deletion (owned teams) |
| member joins / leaves | `invalidateTeamMember` | `TeamsService` accept invite, force-invite, import add, remove, leave |
| repo added to / removed from a team | `invalidateTeamRepo` | `TeamsService.addTeamRepository`, `unlinkTeamRepository` |
| secret-file setting PUT / DELETE | `invalidateRepoSecretFiles` | secret-files routes |
| artisyn upload / import links a new repo | `markTreeScanPending` | `LogsService.upsert`, import |
| import reassigns a session's logs (single-user mode) | `markSessionScanRestart` | `LogsService.importSession` |

A team access-mode switch changes no finding and triggers nothing. The drain recomputes the key
per row and only clears `pending` when nothing changed during its scan.

## API

Routes and access: [server-endpoint-map.md › Secret audit](server-endpoint-map.md); shapes in
`secrets/secret-audit.types.ts`; contract rows `server/test/contract/registry/f27-secret-audit.ts`.
Reads touch only `secret_findings`, `secret_ok_marks`, `secret_scan_state` and the session /
repository links, never `logs.body`.

- **Own sessions of a repository** = live root sessions whose `artisyn` log the caller uploaded,
  linked to any `repositories` row of the URL, plus their live sub-agent sessions; only findings
  with `user_id` = the caller. An occurrence's `sessionId` is the root session (the Logs page),
  `logId` the transcript, `line` the index in `logs.body`.
- **OK at read time** (`findingOkSql`): a `finding` mark matches the `occurrence_key`; a `secret`
  mark the fingerprint *and* a source in its `sources` (a new source re-opens it; marking the
  secret again widens `sources`); a `file` mark a key-file / secret-file-read finding with the
  same path in the mark's repository URL.
- **Report**: secrets grouped by fingerprint (a finding with no value — a secret-file read — by
  rule + path, `secretId: null`), listed only with an open occurrence; origin = oldest occurrence,
  `severity` = the highest, `sources` in order of first appearance. Tiles count open findings
  (key files excluded): `critical` severity, `into:*`, `out-of:*`, category `keyword`, severity
  `info`. `scan` counts root sessions; one is pending while any transcript of its tree has no
  state row or a pending one. Key files have their own route (per path; `findingKey` = latest
  open occurrence, the "OK, this time" target).
- **`others`**: per fingerprint, other users who are current members of a team (any access mode)
  that links the URL and that the caller is a current member of too; counts of people and root
  sessions in that URL only.
- **Marked OK list**: the caller's `file` marks of the URL, marks covering a finding of the
  caller's in the repository, and marks that match none of the caller's findings any more.
- **Session**: owner only; the tree's findings; `status` is `pending` while a transcript of the
  tree was never scanned (no state row or `config_key` NULL), so a re-scan does not flicker it.
- **Team**: current members' own uploads in the team's repositories (`teamMemberRepoRowsSelect`)
  and their sub-agents; aggregates only in `transparent` mode, `perPerson` (every current member,
  zeros included) only for the team owner. Pattern writes bump `team_secret_pattern_versions` in
  the write transaction and then call `SecretScanService.invalidateTeam`.
- **Secret-file setting**: `PUT` stores `(repo owner, repo URL)`; `GET` for a non-owner team
  member projects the default to the `project` deny entries (`resolveRepoSecretFiles`
  `projectOnly`), as `projectHarnessSnapshotForViewer` does for the snapshot itself.

## Client (repo, settings and team UI)

- **Repo main tab `secrets`** (`client/src/viewer/pages/repository/secrets/RepoSecretsTab.tsx`),
  between OTEL and Settings, visible to every caller (own findings only), mounted outside the
  team-wide wrapper like Spend. Sub-tabs Findings / Marked OK / Key files in git live in the `stab`
  URL param (`secret-ui.ts`, `useSecretSubTab`); a main-tab switch drops `stab`, which Settings
  also uses. Findings: tiles, filters, one `SecretRow` per secret with its travel, both OK actions
  (`useSecretOkActions` → every `['secrets', …]` query is refreshed), occurrences with Open ↗
  (`secretLineHref`: `session`, `tab=logs`, `tu` when in a tool call, and `sline=<logId>:<line>`
  for the Logs tab) and "Delete session…" (`DeleteSessionAction`, the session pane's confirm). The
  OK count links to Marked OK. In a team context `TeamSecretAggregates` comes first: aggregates
  (and the owner's per-person table) for `transparent` teams, a privacy note for `restricted` ones.
- **Settings tab `secret-files`** (`SecretFilesSettings.tsx`): custom / default-from-deny-rules /
  no-rules states, Edit list, Reset to default. Editable only in the personal repo view (the PUT
  is owner-only).
- **Team › Settings** is visible to every member: `pages/teams/secret-patterns/` (list, disabled
  reason, re-scan progress; the owner's form runs `POST …/secret-patterns/test` on every edit and
  blocks Save until it passes). Budgets inside it keeps the analytics rule (`canSeeOtel`).
- All three load lazily through `repository-tabs-lazy-group.ts`. The transparent-team join
  disclosure has a secret-findings bullet in `DISCLOSURE_TRANSPARENT_BULLETS`.

## Client (session Secrets tab, Logs markers, MCP card)

- **Session tab `secrets`** (`secrets/SessionSecretsTab.tsx`, lazy through
  `session-tabs-lazy-group.ts`), registry predicate `isSessionOwner`, so only the session owner
  sees it (the All views map omits it like Raw Logs). `SessionDetailPane` fetches
  `GET /sessions/:id/secrets` for the owner only (`SessionSecretsContext.tsx`,
  `useSessionSecretsQuery`, polled while `pending`) and derives the placement
  (`secretsPlacementOf`: `open` / `clean` / `pending`) that `lensRow` uses: right after Summary
  with a red dot (`session-secrets-dot`) when open, last otherwise (algorithm
  `session-lens-row`). States: open findings table (rule, source, mask, "Logs · line N ↗", both
  OK actions, "Delete session…" = the pane's own confirm), "No leaks found" + "N marked OK ↗" +
  rule-set version, "Not scanned yet".
- **Logs markers** (`useSecretLogMarkers.ts`, `SecretLogMarkersContext.tsx`): the same query,
  placed on the rendered root turns by `secret-finding-turns.ts` (tool_use id, else message id in
  the root transcript, else the turn that started the sub-agent holding it). `SecretLogStrip`
  above the log lists every finding with prev / next; `SecretTurnMarkers` draws a marker with the
  mask chip per finding in its turn, grey with an OK chip once marked OK. The `sline=<logId>:<line>`
  link param focuses that finding once (all parts are loaded first) and is then dropped.
- **MCP card** (`SecretMcpCallCard.tsx`): an `into:mcp` finding is a red card naming the server
  and tool with the FR-17c explanation and mask only — in the turn markers, in `ToolCallView`
  (the call's border turns red) and as a red row in the Secrets tab; grey with an OK chip once OK.

## Tests and help

- Algorithm rows: [algorithms/secret-detection.md](algorithms/secret-detection.md).
- API contract: `server/test/contract/registry/f27-secret-audit.ts`.
- Scenario: `tests/scenarios/secrets/s-secrets-01.spec.ts` (S-SECRETS-01, see
  [test/scenarios.md](test/scenarios.md)); the tabs have rows in
  `tests/scenarios/tours/screen-registry.ts` (`repo.secrets`, `repo.settings.secret-files`,
  `session.secrets`).
- In-app help: `user-docs/secret-audit.md` (and «Secret files» in `user-docs/tuning-your-setup.md`).

## Privacy and safety

- No outbound network request: secretlint runs in-process on an in-memory source.
- No value in any log line: the job logs counts, log ids, team ids and error classes only, and
  `last_error` holds the error class, never a message (a query error can echo parameters).
- `open_tool_uses` stores commands only after `redactCommand`.
- Soft delete purges `secret_scan_state` and `secret_findings`; hard delete cascades. Findings are
  derived data and are not exported; an imported session is scanned again.

## Env vars

`SECRET_SCAN_INTERVAL_MS` (default 30000) and `SECRET_SCAN_BATCH` (default 20), optional, with
commented lines in `release-template/.env.example` and `server/.env.example`. An unset or invalid
value falls back to the default. Pacing under CPU load comes from the shared `REBUILD_*`
governor settings.
