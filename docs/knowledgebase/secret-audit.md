---
type: "Architecture Guide"
title: "Secret Audit"
description: "How Log Hub scans claude / claude-subagent transcripts for leaked secrets in the background: the server/src/secrets module, the scan-state table, the ingest and import mark, SecretScanService (claim, lease, full vs append scan, retries, backfill), the config key and the events that invalidate it, the fingerprint key, privacy rules and env vars."
tags:
  - secrets
  - security
  - background-jobs
  - ingest
generated: { by: "claude-code", at: "2026-12-30T04:30:00+04:00" }
---

# Secret Audit

The secret audit finds secrets (API keys, tokens, private keys, team-defined patterns, key files
in `git status`) in stored `claude` / `claude-subagent` transcripts and records **findings**: a
mask, an HMAC fingerprint and a safe context (key, container, shape), never the value. Detection itself is a pure algorithm, documented
with its rows in [algorithms/secret-detection.md](algorithms/secret-detection.md). This article
covers everything around it: the background job, its data flow and its triggers. Table details:
[db-tables.md › Secret audit](db-tables.md#secret-audit).

## Module layout (`server/src/secrets/`)

| File | Role |
|---|---|
| `secret-detection.ts`, `secret-rules.ts`, `private-keys.ts`, `secret-mask.ts`, `secret-context.ts`, `jwt-claims.ts`, `sensitive-files.ts`, `repo-visibility.ts`, `team-patterns.ts`, `key-files.ts`, `transcript-fields.ts`, `secret-file-globs.ts`, `secret-types.ts` | The pure engine (algorithm doc). `SECRET_RULE_SET_VERSION` (now 3) lives in `secret-types.ts`. |
| `secret-fp-key.ts` | `resolveSecretFpKey`: the `server_secrets` row `secret_fp_key` (32 random bytes, created on first use with `ON CONFLICT DO NOTHING`, kept across restarts, no env override) and its 16-hex `keyId`. |
| `secret-scan-findings.ts` | `scanTranscriptLines`: lines → `extractFields` → `detectSecrets` + `detectKeyFiles` → `secret_findings` insert rows. |
| `secret-scan-config.ts` | `loadTranscriptScanConfig` (repos, secret-file globs, team and repository patterns of one transcript) and `computeScanConfigKey`. |
| `secret-file-settings.ts` | `resolveRepoSecretFiles`: a repo's secret-file list (`custom` row, else the owner's newest `denyReadRules`, else `none`). Shared with the secret-files routes. |
| `secret-scan-state.sql.ts` | Writes made outside the job: the ingest mark, the tree / session marks and the invalidation helpers, plus `bumpTeamSecretPatternVersion`. |
| `secret-scan.service.ts` | `SecretScanService`, the drain. |
| `secret-scan.module.ts` | `SecretScanModule` (`@Global`), so ingest and team code inject the service without imports. |
| `secret-audit.controller.ts`, `secret-audit.module.ts` | The API (`SecretAuditModule`): repository, session and team controllers. |
| `secret-audit.service.ts` | Report, key files, OK marks, secret-file setting, session findings. |
| `secret-team.service.ts` | Team aggregates and team patterns (CRUD, dry-run test); exports the shared pattern parse / save check / dry run. |
| `secret-repo-patterns.service.ts` | A repository's own patterns (`repo_secret_patterns`, keyed `(repo owner, repo URL)`): list with the team patterns that also apply, owner-only CRUD. |
| `secret-pattern-owner.guard.ts` | Guard of the team pattern writes: the team owner or a manager (a `TeamManagerOrNotFoundGuard`); any other member gets 404, never 403. |
| `repo-visibility.service.ts` | `RepoVisibilityService`: the background repository visibility check (below). |
| `secret-repo-exposure.sql.ts` | Read / write of a repository's visibility (manual setting + cached check). |
| `secret-audit.sql.ts`, `secret-audit-rows.ts`, `secret-audit.types.ts` | Shared read SQL (own trees, team trees, the OK test), row grouping, response shapes. |

## Data flow

```
upload / import ──(ingest tx)──► log body written
                    └─► secret_scan_state: pending = true, lease cleared,
                        lines_scanned = 0 (full replace) or kept (append)
         after commit ──► SecretScanService.notify()

SecretScanService.drain()
  1. backfill passes (first drains after start only)
  2. admit() → claim batch (SKIP LOCKED + lease) → per transcript:
       load config → config_key → full or append scan, per block of the body:
       scanTranscriptLines → tx: lease still ours? delete (first block of a full scan) +
         insert findings, state (pending = false after the last block, config_key,
         scanned_body_rev, lines_scanned, …), lease renewed
  3. empty claim → governor.reportIdle()

reads (report / session / team routes) ──► secret_findings, secret_ok_marks, secret_scan_state
                                          (never a log body)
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
  `logs.body_rev IS DISTINCT FROM scanned_body_rev` (a body written by a path other than ingest).
  Every worker runs it; it is idempotent.
- **Claim** — `UPDATE … SET lease_until = now() + 600 s WHERE log_id IN (SELECT … WHERE pending
  AND (lease_until IS NULL OR lease_until < now()) … FOR UPDATE SKIP LOCKED)`, up to
  `SECRET_SCAN_BATCH` (default 20) rows. The returned `lease_until` is the claim token.
  Order: free rows before expired retries, then already-scanned transcripts with new lines
  (`config_key IS NOT NULL`, live sessions) before never-scanned ones, then newest `log_id`
  first — a fresh upload is not stuck behind the start-up backfill of old transcripts.
- **One transcript at a time, one block at a time.** The config is loaded first (below). A **full** scan runs when the
  stored `config_key` differs, `lines_scanned = 0`, or the body has fewer elements than
  `lines_scanned`; it starts at line 0. Otherwise an **append** scan reads only the blocks from
  `lines_scanned` on and resumes attribution from the stored `open_tool_uses`. The blocks come
  from `LogBodyReader`, in one read-only `REPEATABLE READ` transaction together with `body_rev`;
  each block hands its open tool calls to the next, so the findings do not depend on where the
  blocks are cut.
- **Write** — one transaction per block: `SELECT … FOR UPDATE` of the state row **with the claimed lease**.
  If the lease is gone (an ingest or an invalidation cleared it during the scan) the result is
  dropped, the scan stops, and the row, still pending, is claimed again. Otherwise: the first block
  of a full scan deletes the transcript's findings, findings are inserted in chunks (`ON CONFLICT (log_id, occurrence_key)
  DO NOTHING`), and the state gets `pending = false` (only after the last block), `config_key`, `scanned_body_rev`,
  `rule_set_version`, `fp_key_id`, `lines_scanned`, `open_tool_uses`, `has_git_status` (sticky
  across appends), `attempts = 0`, `scanned_at`. Before the last block the lease is renewed for
  another 600 s. A scan cut off by a stop or a crash therefore goes on from `lines_scanned`.
- **Failure** — the row stays pending, `attempts + 1`, `last_error` = the error **class** only, and
  `lease_until = now() + backoff` (30 s doubling, capped at 6 h). Retried forever, never dropped.
- **Passes** repeat while a claim returns a full batch; an empty claim calls `reportIdle()`.

### Findings written

- One row per detection: `occurrence_key` = sha256 of `log id | line | field index in the line |
  rule id | range start` — no secret-derived part, and the same for a line whether it was reached
  by a full or an append scan. `line` is the index in the whole body, over all its blocks. `sub_agent_id` is the session
  id of a `claude-subagent` transcript. `user_id` is `logs.user_id` (the owner).
- Key files (FR-9): `rule_id = 'key-file'`, `category = 'key-file'`, stored severity `high`
  (`low` for a certificate bundle), `mask` = what the name looks like, `file_path` = the path,
  `location` = the git status letters (`A` / `M` / `AM` / `R`), no fingerprint, `context` =
  `{ repoDir?, certBundle? }`. **One finding per transcript, repository directory and path**:
  occurrence key over `log id | key-file | repoDir | path` (no line), so a git status repeated on
  every prompt line, or by a later append, adds nothing (`ON CONFLICT DO NOTHING`). The shown
  severity is the read-time level (§ Key-file levels).
- Duplicates: one finding per (line, source, rule, value) — a value repeated in one line (several
  fields, or twice in one field) is stored once (algorithm doc rule 5).
- `context` (jsonb, rule-set version 2+): `{ key?, container?, shape?: { len, charset }, keyword? }`
  from `valueContext` (algorithm doc rule 5) — the identifier the value was assigned to
  (`accountId`, `DB_PASSWORD`, `token`), the kind of text (`json`, `url-query`, `cli-flag`,
  `header`, `env`, `yaml`, `text`), the value's length and character class, and the keyword of a
  Group 3 rule. Never the value or a text snippet. NULL on key-file and file-read findings, and on
  rows written before version 2 (the bump 1 → 2 makes the backfill re-scan every transcript, so
  they are refilled). The migration `0104_secret_findings_context` only adds the column.
- Team pattern hits carry `team_pattern_id`. A pattern that hits its time limit (`SECRET_PATTERN_TIME_LIMIT_MS`, default 50 ms) is set
  `disabled_reason = 'time-limit'` in the write transaction, its team version is bumped and the
  team's transcripts (this one included) are invalidated.

## Config key and invalidation

`config_key` = sha256 of `{ rule-set version, fingerprint key id, [teamId, version] of the
applicable teams, sorted secret-file globs }`, plus `r: [id, regex, severity]` of the enabled
repository patterns **only when there are any** — a transcript with none keeps the key it had
before repository patterns existed, so the upgrade re-scans nothing.

- **Repos of a transcript**: the `log_repositories` links of the artisyn log of its own session or
  of its tree's top session.
- **Secret-file globs**: the union of those repos' lists (`resolveRepoSecretFiles`).
- **Applicable teams**: teams that have one of those repo URLs, whose current members include the
  transcript's owner, and whose `team_secret_pattern_versions.version > 0`. Only their enabled
  patterns run. A team that never had a pattern contributes nothing, so its membership and repo
  changes mark nothing.
- **Repository patterns** (2026-12-08 secret-settings-layout): the enabled `repo_secret_patterns`
  of those repos' `(user_id, repo_url)` pairs. They run with the team patterns (`scope: 'repo'`,
  rule `repo.<id>`, category `team`); the owner's patterns apply to the owner's transcripts only,
  like the secret-file list.
- **Shared within one claimed batch only** (`createScanPatterns`, on `common/lazy-by-key.ts`): the
  repository patterns by owner and URL, the team patterns by transcript owner and URLs. They are read
  after the claim, so a later change clears the lease of the claimed rows and those are scanned again;
  a cache that outlives the batch would miss changes. A pattern that hits its time limit drops them.
  The secret-file list is read per transcript: a new harness snapshot changes it without clearing a
  lease.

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
| repository pattern create / update / delete | `invalidateRepoSecretFiles` | repository secret-patterns routes |
| repository pattern disabled by the time limit | `invalidateRepoSecretFilesScan`, in the scan's write tx | `SecretScanService` |
| artisyn upload / import links a new repo | `markTreeScanPending` | `LogsService.upsert`, import |
| import reassigns a session's logs (single-user mode) | `markSessionScanRestart` | `LogsService.importSession` |

A team access-mode switch changes no finding and triggers nothing. The drain recomputes the key
per row and only clears `pending` when nothing changed during its scan.

## API

Routes and access: [server-endpoint-map.md › Secret audit](server-endpoint-map.md); shapes in
`secrets/secret-audit.types.ts`; contract rows `server/test/contract/registry/f27-secret-audit.ts`.
Reads touch only `secret_findings`, `secret_ok_marks`, `secret_scan_state` and the session /
repository links, never a stored body.

- **Own sessions of a repository** = live root sessions whose `artisyn` log the caller uploaded,
  linked to any `repositories` row of the URL, plus their live sub-agent sessions; only findings
  with `user_id` = the caller. An occurrence's `sessionId` is the root session (the Logs page),
  `logId` the transcript, `line` the index in the whole body, over all its blocks.
- **OK at read time** (`findingOkSql`): a `finding` mark matches the `occurrence_key`; a `secret`
  mark the fingerprint *and* a source in its `sources` (a new source re-opens it; marking the
  secret again widens `sources`); a `file` mark a key-file / secret-file-read finding with the
  same path in the mark's repository URL.
- **Sub-agent and first sighting**: `session.agent` (`sessionId`, `description`, `phase`,
  `startedAt` — the sub-agent's own session row and transcript) names a finding inside a sub-agent
  (`sub-agent “<description>” of “<root>” · <time>`); a finding the root transcript cannot place
  (a workflow's agents) is put on the turn that ran that agent or workflow, with "inside … — expand
  its agent or workflow row". `firstSeenElsewhere` (`at`, `sessionId`, `repoId`, `repoUrl`, null
  unless `seenAgain`) names and links where a repeated value was first seen. A key file of another
  repository already marked OK there (`file` mark of the matched repository, same path) is OK here
  too (`okElsewhere`). Marked OK rows carry `findingFilePath` (a key file's real path).
- **Session label**: occurrences (and key files' `firstSeen` / `stillInGitIn`, the secret-files
  `fromSession`) carry `session: { title, branch, startedAt, subAgent }` — the root session's
  `artisyn` log `first_prompt` / `git_branch` / `start_time`, the same source the Sessions list
  uses; the UI shows `“<title, 60 chars>” · <branch> · <start>` (`sub-agent of “…”`), the id only
  in a tooltip (`sessionLabelText`). The title goes through `sessionTitleOf` (`redactCommand`): a first prompt that
  carries a key would otherwise put the value into a secret API answer.
- **Occurrences** (report and session) carry `context` and `filePath` (the stored `file_path`:
  a key file's repo path, or the local path of a read / written file — the client shows base names
  only). A report secret carries its origin's `context`.
- **Report**: secrets grouped by fingerprint (a finding with no value — a secret-file read — by
  rule + path, `secretId: null`), listed only with an open occurrence; origin = oldest occurrence,
  `severity` = the highest, `sources` in order of first appearance. Tiles count open findings
  (key files excluded): `critical` severity, `into:*`, `out-of:*`, category `keyword`, severity
  `info`. `scan` counts root sessions; one is pending while any transcript of its tree has no
  state row or a pending one. Key files have their own route (per path; `findingKey` = latest
  open occurrence, the "OK, this time" target).
- **`others`**: per fingerprint, other users who are current members of a team (any access mode)
  that links the URL and that the caller is a current member of too; counts of people and root
  sessions in that URL only. A session counts only when such a team's link does not hide it by its
  session rules ([team-session-rules.md](team-session-rules.md)).
- **Marked OK list**: the caller's `file` marks of the URL, marks covering a finding of the
  caller's in the repository, and marks that match none of the caller's findings any more.
- **Session**: owner only; the tree's findings; `status` is `pending` while a transcript of the
  tree was never scanned (no state row or `config_key` NULL), so a re-scan does not flicker it.
- **Team**: current members' own uploads in the team's repositories (`teamMemberRepoRowsSelect`)
  and their sub-agents, without the sessions hidden by the links' session rules (`teamTreeCte`). The team owner and managers (`isTeamOwnerOrManager`, the co-owners) get
  the aggregates and `perPerson` (every current member, zeros included) in **both** access modes;
  any other member gets the aggregates without `perPerson` in a `transparent` team and 404 in a
  `restricted` one (ADLC trainers included: they read prompts, not the secret table). Until
  2026-12-09 a `restricted` team answered 404 to everyone, owner included. Pattern writes bump `team_secret_pattern_versions` in
  the write transaction and then call `SecretScanService.invalidateTeam`.
- **Secret-file setting**: `PUT` stores `(repo owner, repo URL)`; `GET` for a non-owner team
  member projects the default to the `project` deny entries (`resolveRepoSecretFiles`
  `projectOnly`), as `projectHarnessSnapshotForViewer` does for the snapshot itself. `canEdit`
  tells the client the caller owns the repository row, so a team view lets the owner edit too.
- **Repository patterns**: `GET …/secret-patterns` for anyone with repository access (`canEdit`,
  the owner's patterns, and the patterns of the teams holding the URL whose members include the
  owner); `POST` / `PUT` / `DELETE` and `POST …/test` resolve the repository without a team, so
  only the owner reaches them (404 otherwise). Same save check and 400 body as team patterns.

### Admin status

`GET /api/v1/admin/secret-scan` (`secret-scan-admin.ts`, `SecretScanAdminController`,
`SessionAuthGuard` + `AdminGuard`, 403 for a non-admin like the rest of `/api/v1/admin`) feeds
the **Secret scan** card on Admin › System (`SecretScanCard.tsx`, polled every 10 s). Counts
only — the admin role grants no session-data access: `transcripts {total, scanned, pending,
notQueued, failing}` (`total` = `claude` / `claude-subagent` logs of non-deleted sessions,
`notQueued` = no state row yet, the backfill has not reached them), `findings {total,
sessions}`, `errors [{errorClass, transcripts}]` of failing rows, `lastScannedAt`,
`ruleSetVersion`, `intervalMs`, `batch`. No user, session, repository or mask is named.
Contract rows `F27-admin-secret-scan*`; scenario @S-SECRETS-01 step 16.

## Client (repo, settings and team UI)

- **Repo main tab `secrets`** (`client/src/viewer/pages/repository/secrets/RepoSecretsTab.tsx`),
  between OTEL and Settings, visible to every caller (own findings only), mounted outside the
  team-wide wrapper like Spend. Sub-tabs Findings / Marked OK / Key files in git live in the `stab`
  URL param (`secret-ui.ts`, `useSecretSubTab`); a main-tab switch drops `stab`, which Settings
  also uses. Findings: tiles, filters, one `SecretRow` per secret with its travel, both OK actions
  (`useSecretOkActions` → every `['secrets', …]` query is refreshed), occurrences with Open ↗
  (`secretLineHref`: `session`, `tab=logs`, `tu` when in a tool call, and `sline=<logId>:<line>`
  for the Logs tab) and "Delete session…" (`DeleteSessionAction`, the session pane's confirm). The
  OK count links to Marked OK. The tab shows only this repository in every context
  (`secrets-repo-scope`); inside a team it links to the team's Secrets tab (`secrets-open-team`).
- **Team main tab `secrets`** (`TeamDetailPage.tsx`, `ttab=secrets`, every member):
  `TeamSecretAggregates` — aggregates (rule titles from the catalog) and the per-person table for
  the owner and managers in both modes; other members see the aggregates in `transparent` teams
  and the note "shown only to the owner and managers" in `restricted` ones. Until 2026-12-08 it sat on
  top of every repository's Secrets tab inside a team.
- **Settings tab `secret-files`, labelled "Secrets"** (`SecretFilesSettings.tsx`): repository
  visibility, files Claude must not read (custom / default-from-deny-rules / no-rules states, Edit
  list, Reset to default) and `RepoSecretPatternsSection.tsx` (the repository's key formats, owner
  form = the team pattern form with `repoSecretPatternApi`; the team patterns that also apply,
  read-only). Editable when the server's `canEdit` says the caller owns the repository row — in
  the personal view and in a team view alike (an older server without the field: personal view
  only). The tab id stays `secret-files` so old links keep working.
- **Team › Settings** is visible to every member: `pages/teams/secret-patterns/` (list, disabled
  reason, re-scan progress; the owner's and managers' form runs `POST …/secret-patterns/test` on every edit and
  blocks Save until it passes). Budgets inside it keeps the analytics rule (`canSeeOtel`).
- All of them load lazily through `repository-tabs-lazy-group.ts`. The transparent-team join
  disclosure has a secret-findings bullet in `DISCLOSURE_TRANSPARENT_BULLETS`.

## Key-file levels and repository visibility

How loud a key file in git is depends on the repository, so it is computed **at read time**
(`keyFileLevel`, algorithm doc rule 10) and never stored: a repository's remote and visibility
can change (a remote added, the owner's setting, a new probe answer) and one transcript can be
linked to several repositories; computing it per read applies to every finding already stored
with no re-scan. Levels: certificate bundle `low`; another repository's git status
(`cd <dir> && git status`, its remote unknown) `high`; a **local-only** repository (repo_url is
a local-path identity, no remote) `low` — "in git, local repository only (no remote), not pushed
anywhere"; a repository **with a remote** `critical` — "the next push sends it there"; a
**public** one `critical` with the red PUBLIC banner.

- `GET …/secrets/key-files` returns `repo` (`RepoExposure`: `kind`, `display` =
  `host/owner/repo` or the local folder name, `isPublic`, `source` manual / probe, `probe`
  answer + reason + time) and per row `repoDir`, `certBundle`, `level`, `severity`; rows are
  grouped per (repoDir, path) and sorted loudest first. Visibility is read for the repository
  row's owner (the same key as the secret-file list).
- `GET /sessions/:id/secrets` returns `repo` = the loudest of the session's repositories and, on
  key-file findings, `keyFileLevel` and the level's `severity`.
- `GET …/secret-files` returns `visibility`; `PUT …/secret-visibility` (owner only, like the
  secret-file PUT) takes `{ isPublic: true | false | null }` — the manual setting, stored in
  `repo_visibility_settings` per (owner, repo_url); `null` deletes it (back to the check).

**The visibility check** (`RepoVisibilityService`) is the server's **only outbound request**, an
owner-approved exception to offline-first: for a repository whose repo_url is on github.com,
gitlab.com or bitbucket.org, one anonymous HTTPS GET to the host's public API (no credentials, no
cookies, `redirect: manual`, 15 s timeout). Background only, never on a request path, and not in
the first 2 minutes after start-up (the busiest moment): every 60 s a pass claims up to 3 due
repositories (no answer yet, or `next_check_at` passed) by moving `next_check_at` 10 min ahead
(so two workers never check the same one) and checks them one after another. A definite answer
is checked again after 24 h; a failure is retried after 10 min, 1 h, 6 h, then every 24 h
(`failures` counts the consecutive ones; migration 0106). Every such repository is checked, key file or not. A failure (timeout, offline,
5xx, 403 / 429 rate limit, a redirect, an unexpected body) is stored as `unknown` with its reason
and shown as "visibility: unknown (check failed — offline?)"; it is never an error, and only the
reason class is logged at debug level, never a body. `SECRET_REPO_VISIBILITY_CHECK=off` turns
it off (default on; set off in the contract app and the scenario stand). The manual setting wins
over the check (self-hosted hosts, offline installs).

**Seen again**: an occurrence whose fingerprint the same user had in an earlier finding in
another session tree has `seenAgain: true` (read time, `seenAgainSql`; no column). The UI prefixes
the diagnosis with "First seen elsewhere (another session or repository) — this is a repeat:"; an
origin occurrence that is a repeat is labelled "first seen elsewhere", never ORIGIN.

**Another repository** (`repoDir`): at read time the folder name is matched against the owner's
repositories (`matchOtherRepo`, local-path identities only); exactly one local-only match → level
`other-repo-local` (low, "the file belongs to `<folder>` (a local repository, no remote)").

**JWT**: `context.jwt` holds the decoded header and short claims (algorithm doc rule 5); the
"Decode" button on a JWT finding (`JwtDecodeButton.tsx`) shows issuer → audience, subject, the
dates and whether it already expired — the token itself is never stored.

## Client: how a finding reads (diagnosis, chip, Found in)

Counts and grouping: the report tiles (`SecretTiles.tsx`) split the rows by how far the value
went (`secretReachOf`: sent into a tool, typed into a prompt, came back from a tool or file,
elsewhere) so they add up to the row count, with a totals line (rows, critical rows, key files)
and a separate key-files tile; severity chips explain their level in a tooltip
(`severityReason`); an open `info` finding never makes the tab dot, strip or marker red; the session tab and the Logs strip group identical key-file
findings of a session tree into one row ("×N — the same git status in the session and its N−1
sub-agents", `groupSessionFindings`) and both show "N open · M marked OK" (`openOkSummary`). The
strip is sorted by line, shows about three rows until "Show all", and an `info` / `low` item is
neutral, not red.

Every surface — report rows, the occurrence table, the session Secrets tab
(`SessionSecretRow.tsx`), the Logs strip (`SecretLogStrip.tsx`) and the per-line markers
(`SecretTurnMarkers.tsx`), the Key files tab — leads with the diagnosis sentence; raw ids (rule,
source, git status letters) appear only small and muted inside "What is this?" or in a tooltip.

- **Rule catalog** `secrets/secret-rule-info.json` (+ `secret-rule-info.ts`: `ruleInfo`,
  `maskSentence`, `maskShort`, `sourceWords`, `GIT_STATUS_WORDS`, `gitStatusOrigin`): a title and
  a 1–2 sentence explanation (what it is, what it is used for, what someone holding it can do)
  for every rule id the engine can emit; algorithm row SD-318 fails when one is missing. Shown by
  `RuleExplainer` (`SecretExplain.tsx`): an (i) tooltip and an expandable "What is this?".
- **Mask in words** (`MaskExplained`): "value starts with `ATAT`, ends with `5B`, 192 characters"
  with the stored mask muted under it; the diagnosis names the key "Atlassian Cloud API token
  (ATAT…5B, 192 chars)".
- **Which key** (`KeyIdentity`): "key ID b8fd0c2c (same key = same ID)" — the head of the HMAC
  fingerprint — and "also seen in N other places (sessions …)" / "in this session".
- **Where**: "typed into your prompt (transcript line N)", "came back from the Read of `pat.key`",
  "the output of `<command>`", and for a key file "seen in the git status Claude Code put into the
  session context at start (system prompt)" with the letters in words ("AM = added to the index
  and modified since"). Source chips read "file read", "sent to a shell command", … (raw id in the
  tooltip). The Logs strip shows "line N · <title> — <where>" with the whole sentence as tooltip.


Pure helpers in `secrets/secret-ui.ts`, rendered by `SecretDiagnosis.tsx` (shared by
`SecretRow` / `SecretOccurrencesTable` and the session tab):

- **`secretDiagnosis(origin, later)`** — the line at the top of a report row and of a session
  row: `<What> <happened>. → <Do>`. What: a provider kind from the rule id (`Atlassian API token`,
  `GitHub token`, fallback ``A `<ruleId>` secret``), `A private key`, a team pattern, or the
  whole sentence for a key file (`git rm --cached` advice) and a secret-file read ("OK, this file
  always"). Happened: the FR-5 source in words ("came back from file `.env` Claude read", "was
  sent to MCP server github (create_issue)", "came back in the output of `<command>`"). High
  confidence (preset, precise, private key) adds "It is now in the transcript and the model's
  context."; a later occurrence that went further (into a tool, MCP, web) adds "Later also: …" and
  sets the advice. Keyword / context findings use the stored `context`: an id-like key
  (`accountId`, `user_id`, `sha256`, …) → "looks like an ID, most likely not a secret → Mark OK if
  so"; a secret-like key (`isSecretLikeKey`, the client's copy of `isSecretName` plus
  `Authorization`) → "the name says it is a secret"; otherwise "near the word … — may be a
  <Provider> token → Check it". A row with no context (scanned before version 2) gets the plain
  "Possibly a … (guessed from a keyword)" wording.
- **Context chip** next to the mask: `accountId · 24 hex` (`contextChipText`).
- **Found in** (was "Where (value replaced)"): "output of `<command ≤ 80>…`" with the whole command
  in a disclosure, "sent in `<command>`", "file `<base name>`", "your prompt", the MCP server and
  tool. `stripLocalPaths` drops the directories of Windows drive paths and `/Users`, `/home`, …
  paths from commands, and files are always named by `baseName` — never an absolute local path.
  The line number lives in the Open / "Logs · line N" link only.
- Key files: `secret-exposure-ui.ts` (`keyFileSentence`, `visibilityText`, `jwtSummary`) words
  each level; `SecretKeyFileBanner.tsx` puts the red PUBLIC / remote banner on top of the repo
  Secrets tab (with "Is this repository public? Mark it in Settings › Secret files" when unknown);
  the Key files table shows the severity and, under "In git", the level ("local repository only (no
  remote), not pushed anywhere"); the Findings tile turns red with critical key files;
  `SecretVisibilitySetting.tsx` in Settings › Secret files shows the check's answer and the
  override.
- The footers say only "Log Hub never stores the secret itself — only a masked preview."; the
  fingerprint and OK explanation is in `user-docs/secret-audit.md`.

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

- secretlint runs in-process on an in-memory source. The only outbound request is the
  repository visibility check above (a public repository URL, anonymously; never a finding).
- No value in any log line: the job logs counts, log ids, team ids and error classes only, and
  `last_error` holds the error class, never a message (a query error can echo parameters).
- `open_tool_uses` stores commands only after `redactCommand`.
- Soft delete purges `secret_scan_state` and `secret_findings`; hard delete cascades. Findings are
  derived data and are not exported; an imported session is scanned again.

## Env vars

`SECRET_REPO_VISIBILITY_CHECK` (default on; `off` disables the outbound visibility check),
`SECRET_SCAN_INTERVAL_MS` (default 30000), `SECRET_SCAN_BATCH` (default 20) and
`SECRET_PATTERN_TIME_LIMIT_MS` (default 50; one team or repository pattern on one transcript, and the
examples of the save check. It is wall-clock time and blocks the worker), optional, with
commented lines in `release-template/.env.example` and `server/.env.example`. An unset or invalid
value falls back to the default. Pacing under CPU load comes from the shared `REBUILD_*`
governor settings.
