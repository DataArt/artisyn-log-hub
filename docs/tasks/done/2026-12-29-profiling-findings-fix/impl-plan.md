---
type: "Implementation Plan"
title: "Fix the Inefficient Operations Found by the Profiling Mode: plan"
description: "Architecture decisions, contracts and chunks for resolving every profiling finding without changing behaviour."
---

# Implementation plan

## TL;DR

- **No external surface changes**: no route, response, table, column, migration, environment variable, hook
  protocol or version constant changes. No new dependency, service or background job.
- **Nothing is cached between requests, ticks or batches.** Repeats go away because a value that is already
  loaded is passed on, or because one query loads several items. A shared cache was rejected: it would need
  invalidation across cluster workers.
- **OTEL live status (FR-1):** one query loads the scopes of all teams of the caller. The single-team path
  keeps its own queries, because the batch is slower for one team; both use one pure
  function for role and visible users.
- **Idle OTEL roots (FR-2):** the same query runs on every 12th tick (one minute). A marker for examined
  roots was rejected: it could leave a root provisional for good.
- **New internal mechanism: a shared walk over a transcript (FR-3).** Several extractors receive the
  lines of one pass. Measured: a full pass is almost only JSON parsing, and the accumulators are small.
  Merging only the category lists was rejected: three more full passes would remain without a valid reason
  to accept them.
- **One small helper, `lazyByKey`,** keeps configuration for one claimed batch or one tick in three jobs (FR-5,
  FR-12); a failed load is forgotten.
- **Accepted, code unchanged:** the second read of a staged upload for all upload kinds (FR-4), both reads in
  `post-turn-analysis/config` (FR-7), the secret-file list per transcript (FR-12), reports (FR-8), and one item
  per transaction in all jobs.
- **Page load (FR-6):** `staleTime` of 5 s on components that mount after the navigation, but 1 s on the
  Teams page, because opening it must still find out that the user was logged out elsewhere.
- The checks from the requirements are added before the code changes. The task ends with a before/after
  comparison of the derived tables, a memory run and a final profiling run.

## Reference

- [requirements.md](requirements.md), [findings.md](findings.md)
- [Cause of every finding in the code](research/findings-1.md) (section "Finding → cause")
- PoC: [batched query timing](../../../pocs/2026-12-29-2021-batched-query-timing/README.md),
  [cost of each transcript walk](../../../pocs/2026-12-29-2023-shared-transcript-walk/README.md)
- [Profiling findings register](../../../knowledgebase/profiling-findings-register.md)

## Architecture decisions

### Measured results

| Batched query | One item, batched | Full batch, batched |
|---|---|---|
| Team scopes (several teams) | slightly slower | about 3 times faster |
| Repository visibility (several) | equal | about 5 times faster |
| Changed paths and counters (a large tree) | equal | about 4 times faster |

No JIT compilation in any of them. Ids go into a query as an array literal (`'{…}'::int[]`), as
`server-conventions.md` requires. The full-batch forms are what ships; the single-team form does not change.

### FR-1 and FR-7: requests

- `decideTeamScope(user, teamId, facts)` is a pure function in `team-scope.ts`. `resolveTeamScope` keeps its
  queries and signature. `resolveTeamScopes(user, teamIds): Promise<Map<number, TeamScope>>` is new, uses
  the batched query and returns a restricted scope for a team without a row.
- A row loaded by the access check is passed on as an optional last argument (`repo?: RepositoryRow`,
  `team?: Team`). Without it the function loads the row as today, so callers without an access check do not
  change.
- `getRepoSettings` loads the team configuration once and feeds the effective, the team-only and the team
  values; each keeps its own rule. `PUT` calls it after its write.
- `resolveScopeRows` takes optional `filteredLinkIds`; only the ids are passed, never the visible users.
- `loadRepoExposures(db, [{ userId, repoUrl }])` replaces the loop for key files. The main repository uses its
  owner, the others the caller.
- `post-turn-analysis/config` is accepted (c). The two branches are isolated on purpose
  (`Promise.allSettled`), and one shared load would let one failure switch both off.

### FR-2 and FR-10: OTEL projection

- The step runs when a per-instance counter of ticks is at zero: at start, then every
  `OTEL_IDLE_ROOTS_EVERY_TICKS = 12` ticks. The counter is set to zero before the query and raised only after
  a run that queued fewer than `OTEL_RECLASS_BATCH` roots. An error, a full batch or a restart therefore
  repeats it on the next tick. One minute holds for the default `OTEL_PROJECTION_INTERVAL_MS`; a longer
  interval makes the delay longer in proportion, as FR-2 counts in ticks.
- `applyOtelLines(tx, rootId, userId, lines, source, state)` takes the state read under the lock and returns
  `{ …today's fields, state }`. The returned state has every value that the call wrote, with `rt_last_at`
  from `RETURNING`, because the database clock sets it. The caller passes it to the next chunk and never reuses
  an older one.
- The state carries `totalsFresh`. It becomes true only when a chunk found the totals fresh or rebuilt them;
  until then every chunk with calls repeats the check. "Only the first chunk" would be wrong: a first chunk
  whose calls are all stored already returns before the rebuild, and the next one would add its deltas to
  stale totals. `has_realtime` and `transcript_seq` also come from the state.
- The realtime route uses the returned state instead of reading `otel_hook_version` again.

### FR-6: page load

- Known limit: on a direct load of `#/teams`, the list is requested twice when the page mounts more than one
  second after the first answer. A longer `staleTime` there would hide a logout made in another tab.

### FR-3: shared walk

- `walkShared(lines: LineSource, consumers: LineConsumer[])`, next to `line-source.ts`.
  `LineConsumer = { kinds: readonly LineKind[] | null; line(line, index): void | 'done' }`. A consumer sees
  exactly the lines that `lines.only(kinds)` gives it today, with the same index. A line that no active
  consumer wants is not parsed, and the walk ends when all are `done`. No line or line text is kept.
- An extractor becomes a factory with `{ consumer, result() }`. Its exported function stays, as a walk with
  one consumer, so the algorithm tests and other callers do not change.
- Passes after the change:

| Unit | Shared pass | Passes that stay, and why |
|---|---|---|
| `claude`, `claude-subagent`, re-extraction | Statistics, background notifications, deferred tools, harness, skill and rule usage, list flags, Workflow calls, file statistics of all lists, turn walk | Two OKF passes (c): the call pass needs the result pass. One pass for Workflow results and notifications (c), only when there are Workflow calls: it needs their ids, and a result can come before its call |
| `artisyn` | All nine extractors, each with its first-wins, last-wins or newest rule | None |
| `artisyn` heal, per node | File statistics, in the same job as OKF | Two OKF passes (c) |
| `claude-otel` | Hash and summary; fallback call keys are filled in after the pass | None |
| Tool usage rebuild, per node | One walk feeds shell and MCP calls | Pass for results (c): it needs the calls; notifications only when a call is waiting for one |

- The third OKF pass (prior text) is skipped for callers that use only the accesses.
- `extractHookStatus`, first prompt, git branch and git roots take the first valid line.

### FR-5, FR-9, FR-11, FR-12: uploads and jobs

- `loadTreeDerivedInputs(tx, sessionIds)` returns edit records, edit sha, repository roots, tree URLs and
  OKF options per session. It groups the sessions by nearest `artisyn` ancestor and resolves each value once per
  group, with the existing upward walk of that value started at the ancestor: roots, URLs and OKF options may
  come from a higher session than the edit records. A session without such an ancestor is resolved on its own. `writeClaudeDerived` takes the entry as an optional input; uploads and imports omit it.
- `writeClaudeDerived` also takes `deferCosts`. The re-extraction sets it and calls `recomputeSessionCosts`
  after all statistics are written, before the commit. It passes only the sessions whose transcript was
  processed, in groups of `SESSION_COST_RECOMPUTE_BATCH`; other ids would delete or reprice rows that are
  left alone today.
- Team configuration is reused inside one transcript when the two URL lists are equal as sets.
- `renormaliseSessionChangedPaths` writes paths and counters for the whole tree in chunks of 500 rows and
  returns descendants and roots for the file-statistics step in the same transaction.
- One small helper, `lazyByKey(load)`, keeps the promise per key and forgets it when it fails. It is created for
  one claimed batch or one tick and used inside the error handling of each item, by:
  - tool usage rebuild: monitored tools by user and normalised URL;
  - secret scan: repository patterns by user and URL, team patterns by owner and URLs. It is dropped when a
    pattern times out, because that disables the pattern;
  - budgets: scope rows by budget scope.
- The secret-file list stays per transcript, accepted (c): a new harness snapshot changes it without releasing
  the claimed rows, so sharing would miss files. The fingerprint key stays per pass (c).

## External surface

None.

- **API:** no endpoint, parameter, status or body changes.
- **DB:** no table, column, index or migration. Stored rows are equal to today's, which the before/after
  comparison proves. A rolling upgrade is safe: an older worker still examines the idle roots on every tick,
  locks and transactions are the same, and the freshness check stays for rows written by an older server.
- **Other:** no change to the hook protocol, environment variables, file formats or events. The existing
  `OTEL_PROJECTION_INTERVAL_MS` now also sets how often idle roots are examined (12 intervals). The messages to
  the extraction thread are internal to one process. The hashes of changed SQL shapes in profiling output are
  new; the register gets the new hash and keeps the old one while supported versions still send it.

## Test coverage plan

- **Scenario:** the rows of "Checks to add before the code is changed" for FR-1, FR-2, FR-3, FR-5, FR-9, FR-10,
  FR-11 and FR-12, as steps in the files named there. The failing budget is a row with an unknown time zone,
  written directly to the database; so is the missing `otel_session_totals` row of the FR-10 step.
- **Scenario, FR-6:** `s-team-01` and `s-auth-03` steps are added first. The `s-prof-01` step (no
  `repeated-request` for the three URLs) can only pass after the change.
- **API contract:** new cases for existing routes in `f26-budgets.ts` and `f27-secret-audit.ts`.
- **Algorithm:** the existing rows of the touched extractors must pass unchanged. No new algorithm.
- **Dropped,** because the finding is accepted and the code does not change: `f16-post-turn.ts` (FR-7),
  `s-ingest-04` and `s-slife-07` (FR-4).

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Checks: OTEL and transcripts | 5 | First; passes on the unchanged code |
| 2 | Checks: access, jobs and client | 5 | Passes on the unchanged code |
| 3 | Team scopes for OTEL live | 4 | After 1 |
| 4 | Repeated lookups in API calls | 6 | After 2 |
| 5 | OTEL projection | 6 | After 1 |
| 6 | Shared walk: claude and artisyn | 5 | After 1 |
| 7 | Fewer passes: OTEL, OKF and tool usage | 5 | After 6, uses `walkShared` |
| 8 | Uploads and re-extraction | 6 | After 6 and 7, same writers |
| 9 | Configuration in background jobs | 4 | After 2, 4 (`resolveScopeRows`) and 7 |
| 10 | Page load | 4 | After 2 |
| 11 | Comparison and memory runs | 4 | After 3 to 10 |
| 12 | Final profiling run and register | 5 | Last |

### Chunk 1 — Checks: OTEL and transcripts
Today's behaviour of the OTEL and transcript paths is covered before they change.
Where: `tests/scenarios/view` (`s-otel-01`, `s-otel-02`), `tests/scenarios/ingest/s-ingest-02`, `tests/scenarios/repos/s-repo-16`
- [ ] `s-otel-02` covers a member who has not acknowledged, a trainer-only caller and a non-owner in a transparent team, in `/live` and `/live/status`
- [ ] `s-otel-01` covers a late parent link of a subagent with request ids, and more finalisable idle roots than one batch
- [ ] `s-otel-01` covers a chunk with a record without `request_id` sent twice, and two chunks of one root in one tick as described for FR-10, also with a missing totals row and an unchanged first chunk
- [ ] `s-ingest-02` covers the late label and parent link of a skipped subagent upload, and changed lines per session after a re-extraction; `s-repo-16` covers file counts per category and the missing team row of a subagent
- [ ] All new steps pass on the unchanged product code

### Chunk 2 — Checks: access, jobs and client
Today's behaviour of the API lookups, jobs and lists is covered before they change.
Where: `server/test/contract/registry`, `tests/scenarios` (`s-repo-17`, `s-secrets-01`, `s-budg-01`, `s-team-01`, `s-auth-03`)
- [ ] `f26-budgets.ts` has the spend of a manager who has not acknowledged; `f27-secret-audit.ts` has a main repository and another folder with different owners
- [ ] `s-repo-17` covers two owners with different tool lists in one batch; `s-secrets-01` covers a pattern added while a batch is running
- [ ] `s-budg-01` covers a budget that fails next to a healthy one: the healthy one still gives its notice
- [ ] `s-team-01` covers a new team and a deleted repository in the navigation and on Home without a reload; `s-auth-03` covers user B seeing no data of user A in the same tab
- [ ] All new steps and cases pass on the unchanged product code, or the one that fails is named with the missing invalidation from FR-6 that causes it

### Chunk 3 — Team scopes for OTEL live
The number of scope queries does not depend on the number of teams.
Where: `repositories.service.ts`, `team-scope.ts`, OTEL live reader
- [ ] `decideTeamScope` is the only place that decides role, visible users and `analyticsAllowed`; the single-team and multi-team paths both use it
- [ ] `resolveScopeTeams` loads all scopes with a fixed number of queries, for `/live` and `/live/status`
- [ ] `null` and a list of ids stay distinct, the caller is always visible, a trainer-only caller gets only their own rows, and a team without a row is restricted
- [ ] The OTEL live steps of `s-otel-02` pass

### Chunk 4 — Repeated lookups in API calls
A request reads the same row or configuration once.
Where: repositories, teams, tool monitoring, budgets and secret audit services with their controllers
- [ ] `settings`, `tool-monitoring/summary`, `tool-monitoring/config` and `sessions/export-scope` read the `repositories` row once, and `teams/:teamId/members` the `teams` row once; the access checks are unchanged
- [ ] `getRepoSettings` loads the team configuration once, and `PUT` returns the values after its write
- [ ] `spend` loads the links with session rules once and does not pass the visible users on
- [ ] `secrets/key-files` loads the visibility of all repositories in one query keyed by user and URL
- [ ] Callers without a loaded row, M2M routes included, behave as before
- [ ] The contract suite passes for owner, team member and a user without access

### Chunk 5 — OTEL projection
Idle roots are examined once a minute, and the state row is read once per root.
Where: `server/src/logs/otel` (projection service, facts writer, realtime service)
- [ ] The idle step runs on the first tick and every 12th tick, and on the next tick after a full batch or an error; `reportIdleRoots()` runs exactly with it
- [ ] The candidate query and its conditions are unchanged, and nothing records which roots were examined
- [ ] `applyOtelLines` takes and returns the state per Architecture decisions; both callers use the returned one
- [ ] `seq`, change kinds, account fields and totals are the same as before for several chunks of one root
- [ ] The freshness check is skipped only after a chunk of the same transaction found the totals fresh or rebuilt them
- [ ] The OTEL steps of `s-otel-01` pass, with the existing idle-root polls unchanged

### Chunk 6 — Shared walk: claude and artisyn
Independent extractors of a transcript share one pass over the file.
Where: `server/src/logs` (line source, claude and artisyn extractors, turn walk, extraction operations)
- [ ] `walkShared` exists per Architecture decisions and keeps no line or line text
- [ ] The passes of `claude`, `claude-subagent`, `artisyn` and re-extraction match the table in Architecture decisions
- [ ] Each `artisyn` extractor keeps its first-wins, last-wins or newest rule, and the edit-record hash is unchanged
- [ ] File statistics of all category lists come from the shared pass and equal today's per list
- [ ] The existing algorithm tests of the extractors pass without a change to their rows, and no version constant is raised

### Chunk 7 — Fewer passes: OTEL, OKF and tool usage
The other readers of a spooled file make only the passes that need an earlier result.
Where: `server/src/logs` (OTEL chunk, OKF access, file-statistics writer, tool usage builder and MCP call extractor)
- [ ] An OTEL chunk is hashed and summarised in one pass, and its call keys are byte-identical
- [ ] The heal of an `artisyn` upload runs one job per node for file statistics and OKF accesses
- [ ] The OKF prior-text pass is skipped for callers that use only the accesses
- [ ] Tool usage rebuild feeds shell and MCP calls from one walk per node
- [ ] The existing algorithm tests pass without a change to their rows, and no version constant is raised

### Chunk 8 — Uploads and re-extraction
Values that are equal for a tree are loaded once per tree.
Where: `claude-derived-writer.ts`, `session-reextract.service.ts`, `logs.service.ts`, changed-paths and file-statistics writers, OKF access writer
- [ ] Re-extraction loads edit records, edit sha, repository roots, tree URLs and OKF options once per distinct `artisyn` ancestor of a tree
- [ ] Re-extraction recomputes the costs of the processed transcripts together, in the same transaction; rows of other sessions of the tree are not touched
- [ ] An `artisyn` upload loads the OKF options once per tree and the repositories of the log once, after the link is written
- [ ] Changed paths and counters are written per batch of sessions; a session without changed paths gets zero counters, or empty ones when the repository root is unknown
- [ ] URLs for cause statistics, and scopes and thresholds that depend on the user of a log, are still resolved per transcript; the team configuration is reused only for equal URL sets
- [ ] Transactions, locks and deleted-session checks are unchanged

### Chunk 9 — Configuration in background jobs
A claimed batch or tick loads the same configuration once.
Where: tool usage rebuild service, secret scan service, budget threshold scheduler and spend service
- [ ] Tool usage rebuild resolves the monitored tools once per user and URL of a batch, lazily after the claim and inside the error handling of each tree
- [ ] The secret scan shares repository and team patterns within one claimed batch only, and drops them after a pattern timeout; the secret-file list stays per transcript
- [ ] The budget tick reuses the scope of budgets with the same scope, inside the error handling of each budget
- [ ] A failed load is not reused, and the steps added in chunk 2 pass

### Chunk 10 — Page load
One page load sends each list request once per URL.
Where: `client/src/viewer` (users of `['my-repos']`, `['teams']`, `['team-repos', id]`), `s-prof-01`
- [ ] Every user of the three keys that mounts after the navigation has a `staleTime` of 5 s, the Teams page 1 s; the navigation, the new-user check and the global defaults have none
- [ ] `DeleteRepositorySection` and `ImportRepoSessionsDialog` invalidate `['team-repos']`, and `AdminSetTeamOwnerDialog` invalidates `['teams']`
- [ ] Polling, refresh on window focus and the cache reset on a change of user work as before
- [ ] `s-prof-01` has a step that loads Home and gives no `repeated-request` finding for the three URLs; `s-auth-03`, `s-auth-05` and `s-team-01` pass without changes to their existing steps

### Chunk 11 — Comparison and memory runs
Unchanged data and memory are proved against the code before the change.
Where: task folder (`research/` scripts, `notes.md`), `scripts/load-test`; the old code comes from `git archive main` into `tmp/`
- [ ] A one-off script sends the same fixed set of uploads, with a tree of at least two subagents, to the old and the new build and compares every derived table; ids and timestamps are ignored, `seq` is compared by order
- [ ] The comparison shows no difference, and its result is in `notes.md`
- [ ] `large-transcript.js check` passes for 50, 350 and 600 MB
- [ ] Peak memory and ingest time are not above those of the old image measured in the same session, apart from run-to-run variation; the figures are in `notes.md`

### Chunk 12 — Final profiling run and register
Every finding has its answer in both documents.
Where: task folder (`findings.md`, `research/` script), `docs/knowledgebase`
- [ ] The workload from the acceptance criteria runs with `LOGHUB_PROFILING=1` on the old and the new build; every unit named in `findings.md` ran, and findings that the old build cannot reproduce are noted
- [ ] On the new build only accepted findings remain
- [ ] Every item in `findings.md` is `fixed: <check>` or `accepted: <letter, function, reason>`, with new hashes linked to the old ones
- [ ] The register has no `open` row and agrees with `findings.md`; the `perf-findings` script gives no `undecided` finding for the final run
- [ ] `otel-tabs.md` and the articles on uploads, secret audit and tool monitoring describe the new behaviour where it changed
