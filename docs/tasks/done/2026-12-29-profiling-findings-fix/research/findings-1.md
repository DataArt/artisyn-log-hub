---
type: "Research Note"
title: "Codebase research for the plan"
description: "Cause of every profiling finding in the code, with the patterns to reuse."
---

# Context for the plan: 2026-12-29-profiling-findings-fix (GH-298)

Read-only. I changed no file and ran no build, test, lint, SQL or `EXPLAIN`. Callers come from grep and reading.
Not checked by running anything: pass counts and query counts come from reading the code. Marked "not opened" where I rely on the register or requirements only.

Path roots: `R` = the repository root, `S` = `R/server/src`, `C` = `R/client/src`.

## Requirements summary
Every finding of the first profiling run ends as `fixed: <check>` or `accepted: <letter (a)–(f), function, reason>`, in both `findings.md` and the register. No change to stored data, costs, access, API responses, transaction boundaries, lock order or `seq` semantics. No extraction/projection version bump, and no schema change is planned. FR-1 (live-status scopes), FR-2 (idle OTEL step) and FR-6 (page load) must end as fixed. "Low gain" and "too complex" need the owner's approval. The listed checks are added first and pass on the current code. A before/after comparison of derived tables goes to `notes.md`. Batched queries are timed (batch of one and full batch, no JIT). The final profiling run shows only accepted findings. One PR; Open Questions: None.

## Wireframes
None referenced.

## Knowledgebase
- `R/docs/knowledgebase/profiling-mode.md`:
  - The probe finds units by class and method name (`server/profiling/units.cjs`: `JOBS`, `EXPECTED_UNITS`), `processRow` and `ExtractionThread`. A rename needs an edit there.
  - The `picked()` marker must be called inside the job method.
  - S-PROF-01 needs the built stand, not `--dev`.
- `R/docs/knowledgebase/profiling-findings-register.md`: tables per `### <kind> <name>`, `open | fixed | kept | false`, a detail once per unit. The skill script errors on a broken format. (d) → `false`; other accepted → `kept`. When the SQL text changes, add the new hash; drop the old one only once no supported version sends it.
  - It files `74709846aebd98b6` and `2313c39a3ab1602c` under reclassification. `projectRoot` issues them.
- `R/docs/knowledgebase/server-conventions.md`: never bind a JS array as one Drizzle parameter (`malformed array literal`); use `textList()` or a `'{…}'::int[]` literal. Multi-row writes use one batch `INSERT … VALUES`.
- `R/docs/knowledgebase/otel-tabs.md` (~l.148): roots without request ids stay candidates on purpose. Passing candidates as an array parameter made PostgreSQL JIT on every tick (200 ms, not 7), so they stay a subquery. "Each tick also enqueues idle roots" must be updated for FR-2.
- `R/docs/knowledgebase/upload-queue.md`: documents "two passes over a staged body" (`ingest-body.ts`).
- `R/docs/knowledgebase/secret-audit.md`: config key and scan rules.
- `R/docs/knowledgebase/test/scenarios.md`: stand intervals, own stands, mode tags.
- From the index only, not opened: `team-session-rules.md`, `budgets.md`, `okf-usage.md`, `tool-monitoring.md`, `change-surface.md`, `db-schema-code.md`, `algorithms/ingest-hash-skip.md`, `algorithms/ingest-append.md`, `algorithms/otel-live-tree.md`, `algorithms/profiling-findings.md`, `twins-and-cross-cutting-rules.md`.

## Existing patterns
- `S/logs/budgets/spend-read.sql.ts` `resolveScopeRows`: team mode, owner and acknowledged members (`array_agg`) in one statement. Closest model for the FR-1 batch.
- `S/logs/repositories.service.ts:483` `resolveTeamScope(user, teamId)`: the role/visibility decision to extract into a pure shared function.
  - transparent → `visibleUserIds: null`, analytics allowed
  - restricted, plain member → `[self]`, not allowed
  - owner/manager → acknowledged ∪ self, allowed
  - trainer only → acknowledged ∪ self, analytics NOT allowed; `resolveScopeTeams` then uses `[self]`
  - missing team → restricted
  - ~20 other callers stay on the single-team form.
- `S/logs/session-cost/session-cost-writer.ts:82` `recomputeSessionCosts(db, ids[])`: already batched (`drainStaleSessionCosts` uses 500). One call per tree changes which rows are transiently marked `stale`, because ids in the call are excluded.
- `S/logs/change-surface/changed-paths.sql.ts:95` `loadArtisynRootsBySessionIds`: existing batch lookup of roots.
- `S/logs/claude-extractor.ts:1708` `extractFileStatsByCategory`: state per list is only `{result, readToolCalls}`, so one walk can feed one accumulator per distinct list. `extractFileStats` already dedupes equal lists; `extractTurnCauses` already does all thresholds in one walk.
- `S/logs/tool-monitoring/tool-usage-writer.ts` `rewriteTreeToolUsage` takes a `MonitoredToolsResolver` callback: the seam for a lazy per-batch memo.
- `S/common/guards/team-access.guard.ts` already sets `request.team` to the full row; `getMembers` does not use it.
- `assertRepoAccess` (`repositories.service.ts:277`) already returns the full `RepositoryRow`; several callers discard it.
- `S/logs/body-blocks/line-source.ts` `LineSource.only(kinds)`: one parsed line at a time; the memory bound to keep.
- `C/viewer/context/AuthContext.tsx:34` `queryClient.removeQueries()` on user change; stays as is.
- Tests: contract rows are declarative `ContractFamily` cases (`route/actor/params/query/expect/read/write`). S-PROF-01 has its own stand with `LOGHUB_PROFILING=1` and 2 cluster workers.

## Finding → cause
"Batch: no" = no batched or cached variant exists.

### idle-work — FR-2
`idle-otel-roots`: `OtelProjectionService.enqueueIdleRoots` (`S/logs/otel/otel-projection.service.ts:601`), called on every `tick()` (:147) after `drainReclassQueue`. Roots with `has_provisional` and no request ids stay candidates.
- Interval: `OTEL_PROJECTION_INTERVAL_MS`, default 5000 ms. 12 ticks = 60 s of interval. The stand uses 500 ms, so 12 ticks = 6 s; the existing idle-root polls in `s-otel-01` (~l.1414–1462) allow 20 s.
- Full batch = `rowCount === OTEL_RECLASS_BATCH` (50). Candidates already exclude queued roots, so only a race with another worker lowers `rowCount`; that delays roots, it loses none.
- An error leaves `tick()` and is caught by the interval handler, so the counter must be reset to "run next tick" before the call and set only after success. An earlier step that throws, or `stopped`, also skips this step.
- `tick()` runs in every cluster worker; the counter is per instance.
- `rules.cjs` `idleMarkers` compares only with the unit's previous run. Any N ≥ 2 therefore clears the finding, so a clean run does not prove the one-minute target.

### repeated-read — FR-3 / FR-4
**`staged-upload`** (all 4 upload kinds, FR-4): `S/logs/upload-queue-scheduler.service.ts` `ingestRow`: `digestStagedBody` (`S/logs/ingest-body.ts:47`), then `parseAndUpsert` → `spoolUpload`.
- Order today: blank → hash mismatch → tombstone → `checkUnchanged` (foreign/deleted/unchanged; not for appends) → parse. Accept (c).

**`transcript`**, passes per unit (F = number of distinct category lists):

| Unit | Code | Passes today |
|---|---|---|
| upload `claude`, `claude-subagent`; `session-reextract-tick` | `S/logs/claude-derived-extract.ts` `extractClaudeDerived` | root log 11 + F, sub-agent 8 + F; +1 when the OKF prior-text pass runs; several are partial `only()` walks |
| upload `artisyn` | `S/logs/artisyn-derived-extract.ts` | 9 independent walks |
| `artisyn` heal | `S/logs/session-file-stats-writer.ts` `rewriteSessionTreeFileStats` | 2 thread jobs per node on one spooled file (`file-stats`, then `okf-access`) |
| upload `claude-otel` | `S/logs/otel-chunk.ts` | 2 (`computeChunkKey`, `summarizeOtelChunk`) |
| `tool-usage-rebuild-tick` | `S/logs/tool-monitoring/tool-usage-builder.ts:224` `scanToolUsageNode` | 4–6: `walkToolUses` (2 walks each) runs directly and again in `extractMcpCalls` (`mcp-call-extractor.ts:335`), plus lazy background-task walks |

- `artisyn` rules to keep: first prompt, git branch and git roots are first-wins (early exit). `extractEditResultRecords` is first per `tool_use_id`, and its hash depends on insertion order. Repo URLs are distinct in first-seen order. Timestamps are min/max. `otel-status` is newest by timestamp, ties to the later line. `code-inventory` is newest. For `hook-status` I did not read the end of the function, so its rule is unverified.
- OTEL chunk: only the fallback `callKey = requestId ?? chunkKey:lineNo` needs the hash, so one pass can fill keys afterwards. Must stay byte-identical, `lineNo` 1-based.
- OKF prior-text pass (`okf-access-extractor.ts`, "Pass 3", `findNewPointers`): runs only when pointers with `priorChars > 0` exist and stops early. `extractOkfNodeAccess` does not use its result, so it can be skipped there. `extractOkfNodeFacts` (okf-facts) uses `seq`, so it needs it.
- OKF pass 1 → 2 and `tool-calls` before transcripts: accept (c).

### repeated-request, `tab page-load` — FR-6
`C/main.tsx:133` has no `staleTime`, so each later mount refetches.

| Key | Query locations (under `C/viewer/`) |
|---|---|
| `['my-repos']` | `components/AppLeftNav.tsx:102` (60 s poll + focus refetch), `hooks/useNewUserNudge.ts:20`, `pages/main/home/useHomeRepos.ts:192`, `pages/map/useNavTreeInput.ts:136`, `pages/teams/tabs/TeamRepositoriesTab.tsx:51` |
| `['teams']` | `AppLeftNav.tsx:51`, `useNewUserNudge.ts:24`, `components/teams/AccessModeBadge.tsx:52`, `useHomeRepos.ts:195`, `useNavTreeInput.ts:139`, `pages/teams/TeamsPage.tsx:61`, `pages/teams/TeamDetailPage.tsx:108`, `pages/repository/useRepoTeamAccess.ts:17`, `pages/repository/reports/useReportHeaderMeta.ts:12`, `pages/repository/secrets/RepoSecretsTab.tsx:61` |
| `['team-repos', id]` | `components/TeamAccordion.tsx:31` (when expanded), `useHomeRepos.ts:204`, `pages/main/home/HomeThisWeek.tsx:71`, `useNavTreeInput.ts:150`, `TeamRepositoriesTab.tsx:39` (3 s poll while rules apply) |

- Confirmed missing invalidations: `DeleteRepositorySection.tsx:26` and `ImportRepoSessionsDialog.tsx:140` lack `['team-repos']`; `pages/admin/tabs/AdminSetTeamOwnerDialog.tsx:42` lacks `['teams']`.
- **Conflict to settle:** `s-auth-03` step 10 logs out in a second tab, then navigates the first tab to `#/teams` and expects `/login`. If `TeamsPage` gets a 5 s `staleTime` and that happens within 5 s of the last load, no request is sent and no 401 arrives. `s-auth-05` (~l.93) also navigates to `#/teams`. Leaving `TeamsPage` without `staleTime` is safe for these tests, but a hard load of `#/teams` may then still send `/teams` twice (nav, then page). Which components mount late was not measured.

### n-plus-one, API

| Unit | Hash | Cause | Batch exists / direction |
|---|---|---|---|
| `otel/live/status` (FR-1) | `dbf8812d9cf4aeea`, `1116d57894a5333f`, `65b93ca0b2bff753` | `OtelLiveReader.resolveScopeTeams` (`S/logs/otel/otel-live.reader.ts`) → `resolveTeamScope` per team: team+membership row; `loadFilteredLinkIds` (`S/logs/session-rules/session-rules.sql.ts`); `resolveAcknowledgedUserIds` (restricted and privileged only) | no. `getLive` uses the same method |
| `repositories/:repoId/otel/facts` (FR-8) | `0ce190813af9558d`, `366ad22fbd155820`, `80ec05dc3684c2a2` | `S/logs/otel/otel-facts.reader.ts` :552–616, current and `prevWindow` | accept (d) |
| `teams/:teamId/otel/facts` (FR-8) | `1d68cb470f35e000`, `784015276cb96e18`, `96bd46a2a7404e80`, `c3d5c07e73c1d9c5` | same file :683–785 | accept (d) |
| `reports/executive-summary` (FR-8) | `154aa149e773310a`, `70f0bbe6eb405c80`, `ad28286616327ea5`, `d1580cc7a78be154` | `S/logs/reports/executive-summary.service.ts` `computePeriodAggregates`, again at :1040 for the previous period | accept (d) |
| `secrets/key-files` (FR-7) | `e3861e9a26852000` | `S/secrets/secret-audit.service.ts` `keyFiles` (:367) + loop in `otherRepoExposures` (:392) → `loadRepoExposure` (`secret-repo-exposure.sql.ts:17`). Main repo keyed by `repo.userId`, others by the caller | no. Key by (user, url). Also called at :648 and, per URL, :777 |
| `sessions/export-scope` (FR-7) | `c8ff1e970d18022c` | `repositories.controller.ts:3144` `assertRepoAccess` discards the row; `getSessionsForExport` (`repositories.service.ts:1485`) reads it again | pass the row |
| `settings` (FR-7) | `c8ff1e970d18022c` | controller :887 discards the row; `getRepoSettings` (:813) reads it again. Callers without a row: :1279, :1341, `S/m2m/m2m-user-repository-settings.controller.ts:101,:133` | optional row argument |
| `settings` (FR-7) | `bad07a9c99658fe5` | `findTeamRepoConfig` via `resolveEffectiveConfig`, `resolveTeamOnlyConfig` and directly: exactly 3 in the team view, up to 3 in the personal view (2 when a personal config exists) | load once in `getRepoSettings`, feed both rules |
| `spend` (FR-7) | `1116d57894a5333f` | `BudgetAccessService.resolveRepoScope` → `resolveTeamScope`, then `resolveScopeRows` (:246) | pass only `teamScope.filteredLinkIds`. `resolveScopeRows` callers: `spend.service.ts:741,1021,1136,1235`; the job (:1235) has no `teamScope` |
| `tool-monitoring/config` (FR-7) | `c8ff1e970d18022c` | `tool-monitoring.controller.ts:242` discards the row; `buildConfigView` → `loadRepo` (`tool-monitor-config.service.ts:322`) | pass the row; `saveLevelConfig` also calls `buildConfigView` |
| `tool-monitoring/summary` (FR-7) | `c8ff1e970d18022c` | team view only: `loadMonitoredCliTools` → `getLevelConfig` → `loadRepo` | pass the row; it is `getLevelConfig`'s only caller |
| `teams/:teamId/members` (FR-7) | `93e1989b2bc6b3e4` | `TeamAccessGuard`, then `TeamsService.getMembers` (:396) → `getTeam` | use `request.team`; `getTeam` has other internal callers |
| `post-turn-analysis/config` (FR-7) | `8dac91e4b0054227`, `bad07a9c99658fe5` | `post-turn-analysis.controller.ts` runs two `resolveGate()` in `Promise.allSettled`: advisor → `resolveEffectiveConfig` (personal config first), attribution → `resolveTeamOnlyConfig`. Each resolves the team and its config; twice only without a personal config | sharing one promise makes a failed load fail both. Accept (c), or share only on success with a fallback to an own load |
| `auth/login` (FR-7) | `7b02796435c709f2` | `req.logIn` (`auth.controller.ts:133,186,204`) → passport 0.7.0 `sessionmanager.js` regenerate + save; second save at response end per the requirements (express-session not opened) | accept (f) |
| `otel-realtime` (FR-7) | `2c1bbabbdf2e4cd2` | `lockOtelState`, then again in `applyOtelLines` | pass the state (FR-10). The service also re-reads `otel_hook_version` after the apply |
| `otel-realtime` (FR-7) | `615f33676d88352c` | session-owner lock and session-rules lock (`evaluateRootSessionRules`) | accept (d) |

### n-plus-one, `job otel-projection-tick` — FR-10
Files: `S/logs/otel/otel-facts-writer.ts` (writer), `otel-projection.service.ts` (service).

| Hash | Issuer | Decision |
|---|---|---|
| `2c1bbabbdf2e4cd2` | `selectStateForUpdate`: `lockOtelState` (:209) + every `applyOtelLines` (:1529) | **fix**: once per root |
| `03c81524a478733b` | `upsertOtelCalls` (:943), per chunk with calls: freshness + `has_realtime` | needed only for the first chunk with calls; later chunks can reuse |
| `de75b702755c5f50` | `upsertOtelSpans` (:1225) `has_realtime`, per chunk with spans | can come from the state (`rtLastAt`) |
| `6801e03d231dd03a` | state UPDATE at the end of the apply | per chunk, (c) `seq` |
| `f8a8040ca55ef7dd`, `2642f77864555f3e` | `lockOtelState`: insert, deleted check | per root (c) |
| `471dc08f23621cac` | service `groupByRoot`, also for the tag upgrade | per batch (c) |
| `bce7dd11fa95d6ae`, `74709846aebd98b6`, `2313c39a3ab1602c` | service `projectRoot`: bodies, gap-close/`chunk_last_at`, fills | per root (c) |
| `4d1466a2c85964e9`, `6d74c28d1c2182da` | `upsertOtelTags` | per chunk (c) |
| `bd5c6d26bdbef0d1`, `3ed4a31507216ed3` | `upsertOtelCalls`: old rows, insert | per chunk (c) |
| `8e3ea1913a4bea08`, `e9199fd1cbad42ae` | `applyBucketDeltas`, `applyOtelTotalsDeltas` | per chunk (c) |
| `08114c3a77888d90`, `b0926755fa3808a1`, `16e6bafdf679e50e` | `upsertOtelSpans`, recost, `recomputeSpanRollups` | per chunk (c) |
| `6d7c0bd237ec0422`, `af82cd079cacda93`, `7a4393af007db10c` | `rebuildOtelTotals`, `rebuildOtelBuckets` | per root (c) |
| `ff88ef477a70369d` | `lock.nextSeq` | `seq` semantics (c) |
| `fcdd1dae1d9e53a7` | `loadTreeMembership`, from `upsertOtelCalls` and reclassify | per chunk/root (c) |
| `c802f6f59e17a4c5` | `drainReclassQueue` claim, incl. the empty one | (b, c) |
| `b49569b6fdd6b815`, `b7dc25ebd9a6d988`, `f226abf5217c14de` | `reclassifyOtelSession` (:1770) | per root (c) |

- A returned state must carry `userId` (filled when it was NULL), `seq`, `hasSpans`, `hasProvisional`, `otelHookVersion`, `plan`, `seatType`, `provider`, `customBaseUrl`, `accountEventAt`; `rtLastAt` for realtime is set by the DB clock (`now()`), so take it from `RETURNING` if it is reused.
- `applyOtelLines` has exactly two callers: `projectRoot` (:324) and `otel-realtime.service.ts:156`.

### n-plus-one, `job session-reextract-tick` — FR-11
`S/logs/session-reextract.service.ts` `reextractTree` loops over transcripts → `S/logs/claude-derived-writer.ts` `loadInputs` / `writeRows`.

| Hash | Issuer | Direction |
|---|---|---|
| `591928ee450fa4d2` | `reextractOne` pick | (b, c) one tree per transaction |
| `dcd961273faf9ba8` | `readTreeEditSha` | once per tree |
| `f31e11081b1ac9d2`, `ba006ec5553f0a12` | `loadSessionTreeEditRecords`, `resolveSessionRepoRoots` (`changed-paths.sql.ts`) | once per tree, from the nearest `artisyn` ancestor |
| `89bd028072417187` | `resolveSessionTreeRepoUrls` | once per tree |
| `460e0d171df07e53`, `ef14f5c825b6ce12` | `loadOkfExtractOptions` (`S/logs/okf/okf-access-writer.ts`) | once per tree; both resolve to the tree root already |
| `0794d0651d5a54eb`, `60a399657fcb25e2`, `4d7dc4bfb31d3b7f`, `dfdc796207f2135d` | `recomputeSessionCosts(tx, [id])` | batch exists; one call after all stats are written |
| `c46d82d6a0a5914c`, `ccc8a9708f199dec` | `resolveFileStatsScopes`, `resolveCauseStatsScopes`: team and personal configs | per transcript (log user, own URLs); reuse only for equal user and URL list |
| `75b5c5a35af8a8eb` | `getSessionRepoUrls` | per transcript (d) |
| `b9d45d417420e78a`, `e545204223edc08d` | body blocks (`LogBodyReader`) | (c) memory |
| `68d82bba466a8ffe` | `UPDATE logs SET stats_edit_sha256` | per transcript write |
| `06965cc464eb4330` | `registerUnpricedModels` (`S/model-pricing/unpriced-model-registry.ts`) from `session-stats-writer.ts:156` | per transcript; the function already takes a list of ids |
| `eb048f717bcaf232`, `0ac347e961afc202`, `35976c3a65c16dff`, `bee5b8972001f28c`, `28f9e9a5d6092bab` | stats row, request ids (2), `enqueueOtelReclass`, call tokens | per transcript writes |
| `b17fde134d1b898f`, `70332f41528c15e3`, `d2624571edda59c3` | changed paths, change counters | per transcript writes |
| `fdf0e1ef2022d300`, `b5599c37b7ebbd17`, `931fd8c6dad6008a`, `8b37c3c149247e59` | tool stats, harness usage | per transcript writes |
| `f4e60d13da5744cf`, `47f4d85c9a043a81`, `d2a18d4766450e09` | file stats per scope, cause stats | per transcript writes |
| `2b1589b8a9219b5c`, `784ff4c1b15d0ceb`, `e0834081aa0c5003` | OKF access rows, marker | per transcript writes |

`writeClaudeDerived` is shared with uploads and zip import (`writeImportedLog`), so tree-level values should be optional preloaded inputs. Transcript walk savings in FR-3 apply here too (same op `claude-derived`).

### n-plus-one, uploads — FR-9

| Hash | Unit | Issuer / why | Direction |
|---|---|---|---|
| `615f33676d88352c`, `acb0240f3e148836`, `51a5acb9a7659ba9`, `a09b0f76e71b25a4`, `057fb54962a44e4f`, `7c74c9759817303c` | claude, claude-subagent | `lockAndUpsertSession` (`S/logs/logs.service.ts`) in `checkUnchanged` and again in `upsert`: two transactions | (a, c) |
| `f2fc64dfaae6b6d8` | all four | `isTombstoned` (lock-free) + under lock in each transaction: 3×, 2× for `claude-otel` | (a) |
| `dcd961273faf9ba8` | claude, claude-subagent | `readTreeEditSha` in both transactions | (a, c) |
| `c46d82d6a0a5914c` | claude | `listTeamScopesForUrls` from `resolveFileStatsScopes` (tree URLs, distinct and sorted) and `resolveCauseStatsScopes` (own URLs) | reuse if the URL sets are equal; compare as sets |
| `0cb613c6dbb2e758` | artisyn | Steps 5d and 5e both read `log_repositories` after linking | **fix**: read once |
| `460e0d171df07e53`, `ef14f5c825b6ce12` | artisyn | `rebuildNodeOkfAccess` per node → `loadOkfExtractOptions` | **fix**: once per tree |
| `4e577a070bdc69ac`, `ba006ec5553f0a12` | artisyn | `getDescendantSessionIds`, `resolveSessionRepoRoots`: once in `renormaliseSessionChangedPaths`, once in `rewriteSessionTreeFileStats`, same tree and transaction | can be passed on |
| `b17fde134d1b898f`, `70332f41528c15e3`, `d2624571edda59c3` | artisyn | `S/logs/change-surface/session-changed-paths-writer.ts` loop per node. Rows of the whole tree are already in memory | batchable: `inArray` delete, multi-session insert, counters via `excluded.*`. 500 rows × 18 params = 9,000 per statement. Nodes without rows still need zero counters |
| `94d96dcc49fc81cc`, `f4e60d13da5744cf` | artisyn | `replaceSessionFileStats` DELETE per scope and node | (c) |
| `2b1589b8a9219b5c`, `784ff4c1b15d0ceb`, `e0834081aa0c5003` | artisyn | OKF access writes per node | (c) |
| `b9d45d417420e78a`, `e545204223edc08d` | artisyn | body blocks per node | (c) memory |
| `615f33676d88352c` | artisyn | owner lock + session-rules lock | (d) |

### n-plus-one, remaining jobs
**`tool-usage-rebuild-tick` — FR-5** (`S/logs/tool-monitoring/tool-usage-rebuild.service.ts` `drainOnce`)
- `10cdccee1849e25a`, `e3d83ad2407347dc`: `resolveMonitoredTools` per tree. **Fix**: lazy memo by (user, normalised URL), created per claimed batch, resolved inside each tree's try, failed promise removed.
- `c47c6b2df496258c`, `7765d18bf3337970`, `f77fb204be828554`: `claimTrees` per loop; (b, c).
- `fe6213374bc5d782` nodes, `9e2d613b06b4d754` repos, `b52ea0f837646e08` delete, `7a68e39c6e7a892f` insert, `615f33676d88352c` lock, `b9d45d417420e78a` + `e545204223edc08d` blocks: per tree (c).
- `fb28ba89731145ae` (logs) runs **twice per tree** in `tool-usage-writer.ts`: `logsOf(['tool-calls'])` and `transcriptsOf`. One query for both types would halve it; the hash remains per tree. FR-5 does not mention this.

**`secret-scan-tick` — FR-12** (`S/secrets/secret-scan.service.ts`)
- `f0ab461b0d3ea896`: `resolveSecretFpKey` once per `drain()`; repeats when `runPasses` re-drains.
- `62a2bb2c79a79f2c`, `39eb564731b8c365`, `c9b58cf7737666b3`, `b9d2101103268f29`: `backfillPass` pages (c).
- `e3714620798a70af`: `claim` (b, c). `bad43d7c1585df2d`: per-row deleted check (a).
- `0570ff812b701e4e` (repos of the tree): per transcript, `loadTranscriptScanConfig` (`secret-scan-config.ts`).
- `f1a8b2691399f4df`, `54af960b247f8793` (`resolveRepoSecretFiles`), `fd5d8feb5a027895` (repo patterns), `9f9d2e0947e4741d` (team versions): shareable within one claimed batch, keyed by (user, URL) or (owner, URLs).
- `19176d1dae89d092`, `6d4d97d41f020799`, `88d06dc0da4b3ca0`, `b9d45d417420e78a`, `e545204223edc08d`: body revision, line count, blocks (c).
- `42659d9f8bd041b8` lease check (a); `00c1bf63a37443a9`, `c8c14c05eb894f6f`, `6b1a3a2468bbd2dd` writes per block (c).
- Safety of sharing: every invalidation (`secret-scan-state.sql.ts`) sets `pending = true, lease_until = NULL` with no condition on `pending`, so rows claimed before it lose their lease and an old-config result is dropped. Two exceptions:
  - A pattern timeout inside a batch disables the pattern and returns `restarted`: drop the memo then.
  - `54af960b247f8793` reads deny rules from the newest harness snapshot. I found no invalidation for a new snapshot unless a repo link is new, so a batch memo would slightly widen an existing gap. Keep that lookup per transcript, or accept it knowingly.

**`budget-threshold-tick` — FR-12** (`S/logs/budgets/budget-threshold.scheduler.ts` → `spend.service.ts:1224` `computeBudgetSpend`), once per budget
- `665f3bda903ade3f`, `1116d57894a5333f`, `b6efd4afc1b4a451`: `resolveScopeRows`; reusable per tick for the same scope, inside each budget's try, failed load not reused.
- `96fd8f9ac76bd4cd` period bounds, `b86b8c983bf03756` priced trees, `741555bfc6167668` notices (`recordCrossings`): (c).

**Kept**
- `log-body-gz-tick` `adc5332de1c18333`, `855b26b414640ad4`, `5a4467cef862cfd4`: `S/logs/log-body-gz.service.ts` `buildOne` (`claimUncompressed`, `compress`), one block per transaction (b, c).
- `session-retention-tick` `53789b7a0f77acf7`: `S/pat/pat-retention.service.ts:72` `policy.current()`, read by the expiry step and again before tokens are deleted (a).
- `upload-queue-tick` `7a96f7104cd1ff0f`, `9afa4300d2a7060f`, `37ec5f0701e0ff05`: `claimNextPendingRow`, one row per transaction (b, c).

## Test locations
Scenarios in `R/tests/scenarios/`: `auth/` (`s-auth-03`, `s-auth-05`, `s-team-01`), `ingest/` (`s-ingest-02`, `-04`, `-05`), `platform/s-prof-01`, `repos/` (`s-repo-16`, `-17`), `secrets/s-secrets-01`, `sessions/` (`s-slife-07`, `-08`), `view/` (`s-budg-01`, `s-otel-01`, `s-otel-02`, `s-sess-03`). Contract rows: `R/server/test/contract/registry/f16-post-turn.ts`, `f26-budgets.ts`, `f27-secret-audit.ts`.
- `s-otel-01` "DD-5 (idle root)" already covers late request ids and late OTEL data; the late parent link and more than 50 roots are missing.
- f27 "different owners": use `teamId` with another member's `repoId`. The route accepts it; findings stay the caller's own, `repo` exposure uses the row's owner.
- S-PROF-01 currently uploads one plain session. The final-run workload in the acceptance criteria (two teams, sub-agents, idle root, all upload kinds) is far larger.

## Open gaps
1. FR-6: `TeamsPage` `staleTime` versus `s-auth-03` step 10 (above). Needs a decision and a measurement of which components mount late.
2. FR-7 check "one feature fails, the other still answers" in `f16-post-turn.ts`: contract cases are declarative, and I saw no fault-injection field in the optional keys of `types.ts` or in f16. The plan must find data that makes one branch throw, or place the check elsewhere.
3. FR-12 check "a failing budget next to a healthy one" (`s-budg-01`): how to make one budget fail is not established.
4. FR-11: confirm no other reader depends on the transient `stale` marking before costs move to one call per tree.
5. FR-2 has no finding-based proof of the delay (see `idleMarkers`); prove it with the scenario steps.
6. Timings (`EXPLAIN`, JIT), `large-transcript.js` and the baseline profiling run are not done.
7. `extractHookStatus` first/last rule must be read before the `artisyn` walks are merged (`S/logs/artisyn-extractor.ts:295`).
