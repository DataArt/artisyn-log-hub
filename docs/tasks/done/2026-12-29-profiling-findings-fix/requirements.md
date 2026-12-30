---
type: "Task"
title: "Fix the Inefficient Operations Found by the Profiling Mode"
description: "Resolve every finding of the first profiling run: per-team N+1 in the OTEL live status, idle OTEL finalising, transcripts read several times, repeated page-load requests and repeated SQL in API calls, uploads and background jobs."
---

# 2026-12-29: Fix the Inefficient Operations Found by the Profiling Mode

**Status:** done
**Archived:** 2026-12-30
**Priority:** medium
**Type:** feature
**Module(s):** server, client
**Owner:** denis.tsyplakov
**Created:** 2026-12-29
**Tracker:** GH-298 https://github.com/DataArt/artisyn-log-hub/issues/298

## Description

The profiling mode (`LOGHUB_PROFILING=1`, `docs/knowledgebase/profiling-mode.md`) reports operations
that repeat work: the same SQL several times in one unit of work, a file read more than once, a
repeated request of a page, a job that picks the same items again. Its first full run gave findings of
four rules: `idle-work`, `repeated-read`, `repeated-request` and `n-plus-one`. This task covers all of
them. The complete list, with SQL shapes, is in `findings.md` in this folder.

The rules have no thresholds, so not every finding is a defect. Each finding ends in one of two ways:
**fixed**, or **accepted** with a reason taken from the code. None is left without an answer.

The main constraint is that no optimisation changes behaviour. Where the repetition protects something,
the requirement names what must stay.

### When a finding may be accepted

A finding may be accepted only for one of these reasons; the item names the letter and the function:

- **(a)** a deliberate re-check, under a lock or before an irreversible action;
- **(b)** the final empty query of a drain loop;
- **(c)** merging would change a transaction boundary, failure isolation, lock order, `seq` semantics,
  the outcome of an operation or the memory bound;
- **(d)** the runs cover different periods, scopes, locks or rows that only share an SQL shape;
- **(e)** the merged form is measurably slower, with the numbers recorded;
- **(f)** the repeat is inside a third-party library.

"Low gain" and "too complex" need the owner's approval. FR-1, FR-2 and FR-6 must end as fixed.

## Functional Requirements

### Main work

- **FR-1. OTEL live status.** `resolveScopeTeams` (`otel-live.reader.ts`) calls `resolveTeamScope` for
  every team of the user. The scopes of all teams are loaded with a number of queries that does not
  depend on the number of teams. `GET /api/v1/otel/live` uses the same method and is covered too.
  - The single-team and the multi-team path share one function that decides the role and the visible
    users, so the access rules cannot diverge.
  - Must stay: only members who acknowledged the disclosure are visible, plus always the caller; "no
    filter" (`null`) and "nobody" (`[]`) stay distinct; a trainer-only caller sees only their own live
    sessions; links with session rules stay per team; a team missing from the result is treated as
    restricted; nothing is cached between requests.
- **FR-2. Idle OTEL finalising.** `enqueueIdleRoots()` (`otel-projection.service.ts`) examines the same
  roots on every tick. The query and its conditions stay as they are, but the step runs less often: on
  the first tick after start, then every N ticks of the worker, and on the next tick again after a run
  that queued a full batch or failed. N is counted in ticks, not in a fixed time.
  - A root may be finalised up to about one minute later than today, but none may be lost: every
    candidate is found again from the database, also after a restart, an error or a full batch.
  - There is no "already examined" marker, in the database or in memory. A marker would leave a root
    provisional for good when a session with request ids joins the tree later, when a failed
    reclassification dropped its queue row, or when an older worker wrote the data.
  - `reportIdleRoots()` runs exactly when the query runs.
- **FR-3. Transcript reads.** An upload (`claude`, `claude-subagent`, `artisyn`, `claude-otel`) and the
  jobs `session-reextract-tick` and `tool-usage-rebuild-tick` read a temporary transcript file several
  times. The passes are combined where the steps do not depend on each other's result.
  - Candidates: file statistics for all category lists in one walk; the independent `artisyn`
    extractors, each keeping its first-wins or last-wins rule; the two jobs per node of the `artisyn`
    heal; the hash and the summary of an OTEL chunk; the OKF prior-text pass, skipped for callers that
    do not use its result.
  - Accepted (c): the OKF result pass before the OKF call pass, and the `tool-calls` log before the
    transcripts, because the later pass needs the result of the earlier one.
  - A transcript is never loaded whole, and no line text is kept, to save a pass.
  - OTEL call keys stay byte-identical; otherwise a chunk that is sent again is counted twice.
- **FR-4. Staged upload read twice.** Accepted (c) for `claude`, `claude-subagent` and `tool-calls`: the
  first read only hashes, so a torn, deleted-session or unchanged body is dropped before any line is
  parsed or any temporary file is written. The same applies to `artisyn`, `claude-otel` and appends
  unless the plan shows a gain. In that case the outcome is still decided in today's order (blank body,
  wrong hash, deleted session, foreign session, unchanged body, and only then parse errors), with the
  same row status and error kind, because the hook decides from them what to send again.
- **FR-5. Tool usage rebuild.** `tool-usage-rebuild-tick` resolves the monitored tools once per distinct
  user and repository URL of a claimed batch, not once per tree.
  - The configuration is loaded lazily, after the claim and inside the error handling of each tree, and
    a failed load is not reused. `claimTrees` commits the new version before the rebuild, so an error
    outside that handling would leave the whole batch marked as rebuilt without a rebuild.
  - Accepted (c): the tree nodes, deletes, inserts, tool-wrap status, body blocks and the advisory lock
    per tree. Loading nodes for the whole batch would let a session deleted meanwhile get its rows back.

### Other findings

- **FR-6. Page load.** `GET /api/v1/repositories`, `GET /api/v1/teams` and
  `GET /api/v1/teams/:teamId/repositories` are each sent more than once per page load. The `QueryClient`
  in `client/src/main.tsx` sets no `staleTime`, so a component that mounts later requests the same data
  again. The target is one request per distinct URL.
  - The queries `['my-repos']`, `['teams']` and `['team-repos', id]` get a `staleTime` of a few seconds
    (at most 5), only on the components that mount late, and not as a global default.
  - A longer value is not allowed: opening `#/teams` must still find out that the user was logged out
    elsewhere, and window focus must still refresh the lists.
  - The user's own changes are visible at once. Missing invalidations are added:
    `DeleteRepositorySection.tsx` and `ImportRepoSessionsDialog.tsx` for `['team-repos']`,
    `AdminSetTeamOwnerDialog.tsx` for `['teams']`.
  - The cache is still dropped when the user changes.
- **FR-7. Repeated lookups in API calls.** The same row or configuration is read more than once per
  request:
  - The `repositories` row in `settings`, `tool-monitoring/summary`, `tool-monitoring/config` and
    `sessions/export-scope`, and the `teams` row in `teams/:teamId/members`: the row loaded by the access
    check is passed on. The access check stays, and so does the lookup for callers without one.
  - `team_repo_config` in `settings`: loaded once per call of `getRepoSettings`. `PUT` returns the values
    after its write. The effective configuration and the team-only attribution keep their own rules.
  - `team_repo_config` and the teams of a repository in `post-turn-analysis/config`: shared only if a
    failure of one feature still leaves the other one working; otherwise accepted (c).
  - `spend`: only the ids of the links with session rules are passed on. The visible users are not,
    because the page scope and the budget scope differ for a manager who has not acknowledged.
  - `secrets/key-files`: visibility is loaded in one query keyed by user and repository URL. The main
    repository uses its owner, the other folders use the caller.
  - `POST /api/v2/otel-realtime`: the locked state row is passed on instead of being read again. The
    advisory locks are accepted (d): they are two different locks.
  - `POST /api/v1/auth/login`: accepted (f). The session is regenerated against session fixation and
    then saved, and the library saves it again at the end of the response.
- **FR-8. Reports.** Accepted (d): `reports/executive-summary` and `otel/facts` of a repository and of a
  team run the same queries for the current and the previous period.
- **FR-9. Uploads.**
  - Fixed: the OKF options in the `artisyn` heal are loaded once per tree; the repositories linked to a
    log are read once, after the link is written.
  - Fixed if the plan confirms it: `session_changed_paths` and the change counters in `session_stats` are
    written per batch of sessions. A session without changed paths still gets its zero counters.
  - Accepted (a, c): the deleted-session checks, tree locks, owner lookup, the `sessions` upsert, the
    tree edit sha, and the file statistics per scope. The check for an unchanged body and the write are
    two transactions; merging them would hold the tree lock during parsing.
  - The team configuration is reused only where both lists of repository URLs are equal.
- **FR-10. OTEL projection.** `applyOtelLines` takes the locked state and returns the updated one, and the
  loop over the chunks of a root passes it on. The state row is then read once per root.
  - `seq` grows with every chunk. A stale state must never be reused.
  - The freshness check of totals and buckets is repeated for every chunk that has calls until one of them found
    the totals fresh or rebuilt them, because an older server may have written the rows and a chunk without
    changes rebuilds nothing.
  - Accepted (b, c): one transaction per root, one apply per chunk, one reclassification claim per
    transaction, and the final empty claim. Merging roots would let one bad root lose the data of others.
- **FR-11. Session re-extraction.**
  - Once per tree: the hook edit records, the tree edit sha, repository roots, the repository URLs used
    for file statistics, and OKF snapshots. Each is resolved from the nearest `artisyn` ancestor, as
    today. Costs are recomputed once per tree, after all statistics are written.
  - Per transcript: the repository URLs used for cause statistics (`getSessionRepoUrls` reads only the
    session's own links, and a subagent has none), the scopes and thresholds that depend on the user of
    each log, body reads and the writes of derived rows.
  - Prices depend on the model of each session. Only the price date is shared.
- **FR-12. Remaining jobs.**
  - `secret-scan-tick`: no configuration outlives a claimed batch, and it is loaded after the claim. A
    row scanned with an old configuration would not be scanned again. Accepted (a, c): the lease check
    and the state write per block, block reads and backfill pages.
  - `budget-threshold-tick`: the scope may be reused within one tick for budgets with the same user or
    team and URL, inside the error handling of each budget. The rest is accepted (c): one failing budget
    must not stop the notices of the others.
  - `session-retention-tick`: accepted (a). The token policy is read again before tokens are deleted.
  - `upload-queue-tick` and `log-body-gz-tick`: accepted (b, c). One item per transaction keeps leases,
    append order and the memory bound.

### Outcome

- **FR-14.** `docs/knowledgebase/profiling-findings-register.md` keeps the decision for every finding:
  `open`, `fixed`, `kept` or `false`. An item accepted under (d) is `false` there, any other accepted item
  is `kept`. The `perf-findings` skill checks findings against it before it reports. The article and the
  skill exist; this task turns every `open` into `fixed` or `kept` and adds changed hashes.
- **FR-13.** Every item in `findings.md` is marked `fixed: <check>` or `accepted: <letter, function,
  reason>`. `<check>` names the algorithm row, contract row or scenario step that proves unchanged
  behaviour. If a query that stays repeated changes its text, its new hash is added under the same unit
  with a link to the old one. Any other unknown hash in the final run is a new finding of this task.

## Checks to add before the code is changed

No existing check was found for these cases. Each one is a step or row in an existing file, is added
first, and passes on the current code.

| FR | File | Case |
|---|---|---|
| FR-1 | `s-otel-02` | A member who has not acknowledged, a trainer-only caller and a non-owner in a transparent team, in both `/live` and `/live/status` |
| FR-2 | `s-otel-01`, idle root step | A subagent with request ids gets its parent link later, with an unchanged body |
| FR-2 | `s-otel-01`, idle root step | More finalisable roots than one batch: all of them are finalised |
| FR-3 | `s-otel-01` | A chunk with a record without `request_id` is sent twice and counted once |
| FR-3 | `s-repo-16` | File counts per category, not only the names |
| FR-4 | `s-ingest-04`, `s-slife-07` | Only if one pass is chosen: a torn and malformed body; a malformed body of a deleted session |
| FR-5 | `s-repo-17` | Two owners with different tool lists in one batch |
| FR-6 | `s-prof-01` | No `repeated-request` finding for the three URLs |
| FR-6 | `s-team-01` | A new team and a deleted repository show in the navigation and on Home without a reload |
| FR-6 | `s-auth-03` | User A logs out and user B logs in within one tab: B sees no data of A |
| FR-7 | `f16-post-turn.ts` | One feature fails, the other one still answers |
| FR-7 | `f27-secret-audit.ts` | Main repository and another folder with different owners |
| FR-7 | `f26-budgets.ts` | Spend for a manager who has not acknowledged |
| FR-9 | `s-ingest-02` | A skipped subagent upload still applies a late label and parent link |
| FR-10 | `s-otel-01` | Two chunks of one root in one tick, with an overlapping call, a newer account value and a new tag: calls, totals, account and the `since` delta; the same with a missing `otel_session_totals` row and an unchanged first chunk |
| FR-11 | `s-ingest-02` | Re-extraction of a tree with a subagent: changed lines per session |
| FR-11 | `s-repo-16` | A subagent gets no team row in `session_cause_stats` |
| FR-12 | `s-secrets-01` | A pattern is added while a batch is running |
| FR-12 | `s-budg-01` | A failing budget next to a healthy one |

A row is dropped if its finding ends as accepted and the code is not changed.

## Non-Functional Requirements

- No change in stored data, costs, report figures, access rules or API responses.
- No extraction or projection version constant is raised, so an upgrade does not rework existing data.
- Compatible with installed older hooks and with a rolling upgrade in which an older worker still runs.
  No schema change is planned; if one is needed, it is made with a forward migration.
- Transaction boundaries, lock order and one-item-per-transaction processing stay as they are. Holding
  locks longer to save a query is not an improvement.
- A batched query is not slower than the queries it replaces. Timings or `EXPLAIN (ANALYZE, BUFFERS)` for
  a batch of one and a full batch, on a database with thousands of sessions, are recorded and show no JIT
  compilation.
- Works the same in cluster mode and with the profiling mode off.
- Tests follow the policy in `CLAUDE.md`: algorithm rows, contract registry rows and steps in existing
  scenarios only.

## Acceptance Criteria

- [ ] Every row of "Checks to add before the code is changed" that applies passes on the code before the
      change and after it.
- [ ] Derived data: the same fixed set of uploads, processed by the build before and after the change,
      gives equal rows in every derived table written by uploads, `session-reextract-tick`,
      `tool-usage-rebuild-tick` and `otel-projection-tick`. Generated ids and timestamps are ignored;
      `seq` is compared by order. The set has a tree with at least two subagents. This is a one-off
      comparison, and its result is recorded in `notes.md`.
- [ ] FR-1: `GET /api/v1/otel/live/status` of a user in several teams gives no `n-plus-one` finding; the
      visible data is the same in both team access modes.
- [ ] FR-2: with an unchanged set of candidates, repeated ticks give no `idle-otel-roots` finding. A root
      is finalised when request ids arrive later, when OTEL data arrives after the transcript, and when a
      session with request ids joins the tree later. The added delay is at most about one minute.
- [ ] FR-3: the number of passes over a transcript is lower for every listed unit, or the remaining passes
      are accepted.
- [ ] FR-3: `scripts/load-test/large-transcript.js` passes on the smallest host profile for 50, 350 and
      600 MB; peak memory and ingest time are not higher than those of the previous image measured in the
      same session, apart from run-to-run variation.
- [ ] FR-4: a wrong hash, a blank body, a deleted session, a foreign session and an unchanged body are
      handled as before.
- [ ] FR-5: configuration queries do not grow with the number of claimed trees of one user and
      repository; an error in one tree does not affect the others.
- [ ] FR-6: one page load sends each of the three requests once per distinct URL. The user's own change is
      visible at once; a change made elsewhere is visible on the next navigation that mounts the list,
      once 5 seconds have passed since the last load.
- [ ] FR-6: `s-auth-03` and `s-auth-05` pass without changes to their existing steps.
- [ ] FR-7: every lookup listed as fixed gives no finding; response status and body are unchanged for the
      owner, a team member and a user without access.
- [ ] FR-11: the rows of `session_cause_stats` and `session_file_stats`, with scopes and thresholds, are
      identical for the root and for a subagent before and after a re-extraction.
- [ ] FR-13: `findings.md` has no unchecked item.
- [ ] FR-14: the register has no `open` row, agrees with `findings.md`, and the `perf-findings` script run on the
      findings of the final profiling run gives no `undecided` finding.
- [ ] Final profiling run on the scenario stand with `LOGHUB_PROFILING=1`: only findings marked `accepted`
      remain. The workload has a user in at least two teams (one per access mode), a tree with at least two
      subagents, at least two trees claimed in one tick, an idle OTEL root for more than two runs of the
      idle step, and all upload kinds. Every unit named in `findings.md` ran. The same workload on the
      code before the change reproduces the findings marked `fixed`; any it cannot reproduce is noted.

## Common sense considerations

- Unchanged behaviour is proved per fixed item by a named check, plus one before/after comparison of the
  derived tables.
- Jobs not covered by the upload, OTEL, secret and budget scenarios are checked by `s-repo-17` (tool usage
  rebuild), `s-ingest-02` and `s-ingest-05` (re-extraction), `s-sess-03` (body compression) and
  `s-slife-08` (retention).
- The second read of a staged `claude`, `claude-subagent` or `tool-calls` body stays, because it lets
  unchanged and torn uploads finish cheaply.
- The idle OTEL step is slowed down instead of remembering which roots were examined.
- The whole task is delivered at once, in one pull request.
- A slower batched query is a valid reason to accept a finding, if the numbers are recorded.

## Open Questions

None.

## Notes
