---
type: "Reference"
title: "Findings to resolve: profiling findings fix"
description: "Checklist of every profiling finding this task covers: rule, unit of work and SQL shape, with a place for its resolution."
tags: [performance, profiling]
generated: { by: "claude-code", at: "2026-12-30T04:30:00+04:00" }
---

# Findings to resolve

One checkbox per finding, grouped by rule and unit. A detail of `n-plus-one` is the hash of the SQL
shape, listed under "SQL shapes". Each item is `fixed: <check>`, the check that proves unchanged
behaviour, or `accepted: (<letter>), <function>, <reason>` with a letter of
[requirements.md](requirements.md). How the runs were made: [notes.md](notes.md).
Long shapes are cut in the middle with `…`; the hash is of the full shape.

## idle-work

### job otel-projection-tick

- [x] `idle-otel-roots` — fixed: S-OTEL-01 steps DD-5 (idle root) and FR-2

## repeated-read

### job session-reextract-tick

- [x] `transcript` — accepted: (c), `extractClaudeDerived`, `extractOkfAccessOnly`, the independent extractors share one pass. The two OKF passes stay: the call pass needs the result of the OKF result pass, and so does the pass for the results of Workflow calls

### job tool-usage-rebuild-tick

- [x] `transcript` — accepted: (c), `scanToolUsageNode`, one walk feeds shell and MCP calls; the pass for the results needs these calls

### upload artisyn

- [x] `staged-upload` — accepted: (a, c), `digestStagedBody` before `spoolUpload`, the first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file
- [x] `transcript` — accepted: (c), `rewriteSessionTreeFileStats`, the uploaded log is read in one shared pass. What is left are the transcripts of the tree when their file statistics are rebuilt: a pass for file statistics and OKF calls, which needs the result of the OKF result pass before it

### upload claude

- [x] `staged-upload` — accepted: (a, c), `digestStagedBody` before `spoolUpload`, the first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file
- [x] `transcript` — accepted: (c), `extractClaudeDerived`, `extractOkfAccessOnly`, the independent extractors share one pass. The two OKF passes stay: the call pass needs the result of the OKF result pass, and so does the pass for the results of Workflow calls

### upload claude-otel

- [x] `staged-upload` — accepted: (a, c), `digestStagedBody` before `spoolUpload`, the first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file
- [x] `transcript` — accepted: (c), `extractUpload`, `ingestOtelChunk`, one pass gives the key and the summary before the transaction opens; the second writes the lines to `logs_otel` inside it. Keeping the lines from the first pass would hold the chunk in memory

### upload claude-subagent

- [x] `staged-upload` — accepted: (a, c), `digestStagedBody` before `spoolUpload`, the first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file
- [x] `transcript` — accepted: (c), `extractClaudeDerived`, `extractOkfAccessOnly`, the independent extractors share one pass. The two OKF passes stay: the call pass needs the result of the OKF result pass, and so does the pass for the results of Workflow calls

## repeated-request

### tab page-load

- [x] `GET /api/v1/repositories` — fixed: S-PROF-01 step 5, S-TEAM-01 steps 12 and 13, S-AUTH-03 step 12
- [x] `GET /api/v1/teams` — fixed: S-PROF-01 step 5, S-TEAM-01 steps 12 and 13, S-AUTH-03 step 12
- [x] `GET /api/v1/teams/:teamId/repositories` — fixed: S-PROF-01 step 5, S-TEAM-01 steps 12 and 13, S-AUTH-03 step 12. On the old build seen in the scenario run only

## n-plus-one

### api GET /api/v1/otel/live/status

- [x] `1116d57894a5333f` — fixed: S-OTEL-02 step FR-1
- [x] `65b93ca0b2bff753` — fixed: S-OTEL-02 step FR-1
- [x] `dbf8812d9cf4aeea` — fixed: S-OTEL-02 step FR-1

### api GET /api/v1/repositories/:repoId/otel/facts

- [x] `0ce190813af9558d` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Not reproduced on the old build
- [x] `366ad22fbd155820` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters
- [x] `80ec05dc3684c2a2` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. On the old build seen in the scenario run only

### api GET /api/v1/repositories/:repoId/reports/executive-summary

- [x] `154aa149e773310a` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period. On the old build seen in the scenario run only
- [x] `70f0bbe6eb405c80` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period
- [x] `ad28286616327ea5` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period
- [x] `d1580cc7a78be154` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period

### api GET /api/v1/repositories/:repoId/secrets/key-files

- [x] `e3861e9a26852000` — fixed: contract F27-key-files-two-owners

### api GET /api/v1/repositories/:repoId/sessions/export-scope

- [x] `c8ff1e970d18022c` — fixed: contract F17-export-scope and its team and outsider cases

### api GET /api/v1/repositories/:repoId/settings

- [x] `bad07a9c99658fe5` — fixed: contract F14-settings-team and F14-settings
- [x] `c8ff1e970d18022c` — fixed: contract F14-settings and its team and outsider cases

### api GET /api/v1/repositories/:repoId/spend

- [x] `1116d57894a5333f` — fixed: contract F26-spend-team-repo-manager-unacknowledged

### api GET /api/v1/repositories/:repoId/tool-monitoring/config

- [x] `c8ff1e970d18022c` — fixed: S-REPO-17

### api GET /api/v1/repositories/:repoId/tool-monitoring/summary

- [x] `c8ff1e970d18022c` — fixed: S-REPO-17

### api GET /api/v1/teams/:teamId/members

- [x] `93e1989b2bc6b3e4` — fixed: contract F11-list-owner, F11-list-manager, F11-list-outsider

### api GET /api/v1/teams/:teamId/otel/facts

- [x] `1d68cb470f35e000` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters
- [x] `784015276cb96e18` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Not reproduced on the old build
- [x] `96bd46a2a7404e80` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Not reproduced on the old build
- [x] `c3d5c07e73c1d9c5` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters

### api GET /api/v2/post-turn-analysis/config

- [x] `8dac91e4b0054227` — accepted: (c), `getConfig` (`Promise.allSettled`), two features resolve the same team and configuration on their own: one shared load would let a failure of one switch both off
- [x] `bad07a9c99658fe5` — accepted: (c), `getConfig` (`Promise.allSettled`), two features resolve the same team and configuration on their own: one shared load would let a failure of one switch both off

### api POST /api/v1/auth/login

- [x] `7b02796435c709f2` — accepted: (f), the login and session libraries, the login library regenerates the session against session fixation and saves it; the session library saves it again when the response ends

### api POST /api/v2/otel-realtime

- [x] `2c1bbabbdf2e4cd2` — fixed: S-OTEL-01 step FR-10
- [x] `615f33676d88352c` — accepted: (d), `OtelRealtimeService`, two different advisory locks: the owner of the session and the session rules of its root

### job budget-threshold-tick

- [x] `1116d57894a5333f` — accepted: (d), `resolveScopeRows`, the rows of a scope are resolved once per tick for all its budgets; the repeats are other scopes (checked by S-BUDG-01 step 9)
- [x] `665f3bda903ade3f` — accepted: (d), `resolveScopeRows`, the rows of a scope are resolved once per tick for all its budgets; the repeats are other scopes (checked by S-BUDG-01 step 9)
- [x] `741555bfc6167668` — accepted: (c), `tick`, `recordCrossings`, period, spend, notices and events per budget: a failing budget must not stop the notices of others
- [x] `96fd8f9ac76bd4cd` — accepted: (c), `tick`, `recordCrossings`, period, spend, notices and events per budget: a failing budget must not stop the notices of others
- [x] `b6efd4afc1b4a451` — accepted: (d), `resolveScopeRows`, the rows of a scope are resolved once per tick for all its budgets; the repeats are other scopes (checked by S-BUDG-01 step 9)
- [x] `b86b8c983bf03756` — accepted: (c), `tick`, `recordCrossings`, period, spend, notices and events per budget: a failing budget must not stop the notices of others

### job log-body-gz-tick

- [x] `5a4467cef862cfd4` — accepted: (b, c), the drain of `LogBodyGzService`, one block per transaction keeps memory and locks small; the last claim finds nothing left
- [x] `855b26b414640ad4` — accepted: (b, c), the drain of `LogBodyGzService`, one block per transaction keeps memory and locks small; the last claim finds nothing left
- [x] `adc5332de1c18333` — accepted: (b, c), the drain of `LogBodyGzService`, one block per transaction keeps memory and locks small; the last claim finds nothing left

### job otel-projection-tick

- [x] `03c81524a478733b` — accepted: (c), `applyOtelLines`, freshness of totals and buckets: checked for each chunk until one found them fresh or rebuilt them, because an older server may have written the rows; new hash `ab115232daedc9a7`
- [x] `08114c3a77888d90` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `16e6bafdf679e50e` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `2313c39a3ab1602c` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `2642f77864555f3e` — accepted: (c), `projectRoot`, one transaction per root, a failing root must not lose the data of others
- [x] `2c1bbabbdf2e4cd2` — accepted: (c), `projectRoot`, one transaction per root, the state row is read once per root, under its lock; the repeats are other roots
- [x] `3ed4a31507216ed3` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `471dc08f23621cac` — accepted: (c), `projectRoot`, one transaction per root, a failing root must not lose the data of others
- [x] `4d1466a2c85964e9` — accepted: (c), `projectRoot`, one transaction per root, a failing root must not lose the data of others
- [x] `6801e03d231dd03a` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it; new hash `87d29678c43988b3`
- [x] `6d74c28d1c2182da` — accepted: (c), `projectRoot`, one transaction per root, a failing root must not lose the data of others
- [x] `6d7c0bd237ec0422` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `74709846aebd98b6` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `7a4393af007db10c` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `8e3ea1913a4bea08` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `af82cd079cacda93` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `b0926755fa3808a1` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `b49569b6fdd6b815` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `b7dc25ebd9a6d988` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `bce7dd11fa95d6ae` — accepted: (c), `projectRoot`, one transaction per root, a failing root must not lose the data of others
- [x] `bd5c6d26bdbef0d1` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `c802f6f59e17a4c5` — accepted: (b, c), `drainReclassQueue`, one reclassification per transaction, and a last query that finds the queue empty
- [x] `de75b702755c5f50` — fixed: S-OTEL-01 step FR-10
- [x] `e9199fd1cbad42ae` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it
- [x] `f226abf5217c14de` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `f8a8040ca55ef7dd` — accepted: (c), `projectRoot`, one transaction per root, a failing root must not lose the data of others
- [x] `fcdd1dae1d9e53a7` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time
- [x] `ff88ef477a70369d` — accepted: (c), `drainReclassQueue`, reclassification and recalculated totals of one root at a time

### job secret-scan-tick

- [x] `00c1bf63a37443a9` — accepted: (b, c), `claim`, `scanOne`, claim, log row and old findings of each transcript
- [x] `0570ff812b701e4e` — accepted: (c), `loadTranscriptScanConfig`, the repositories of the tree and the secret-file list are read per transcript: a new harness snapshot changes the list without releasing the claimed rows, so sharing would miss files
- [x] `19176d1dae89d092` — accepted: (a, c), the write of a scanned block, lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped
- [x] `39eb564731b8c365` — accepted: (b, c), `backfillPass`, the backfill works page by page. Not reproduced on the old build
- [x] `42659d9f8bd041b8` — accepted: (a, c), the write of a scanned block, lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped
- [x] `54af960b247f8793` — accepted: (c), `loadTranscriptScanConfig`, the repositories of the tree and the secret-file list are read per transcript: a new harness snapshot changes the list without releasing the claimed rows, so sharing would miss files
- [x] `62a2bb2c79a79f2c` — accepted: (b, c), `backfillPass`, the backfill works page by page. Not reproduced on the old build
- [x] `6b1a3a2468bbd2dd` — accepted: (a, c), the write of a scanned block, lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped
- [x] `6d4d97d41f020799` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `88d06dc0da4b3ca0` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `9f9d2e0947e4741d` — accepted: (d), `createScanPatterns`, repository and team patterns are loaded once per owner and URLs of a claimed batch; the repeats are other owners or repositories (checked by S-SECRETS-01 step 16b)
- [x] `b9d2101103268f29` — accepted: (b, c), `backfillPass`, the backfill works page by page. Not reproduced on the old build
- [x] `b9d45d417420e78a` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `bad43d7c1585df2d` — accepted: (b, c), `claim`, `scanOne`, claim, log row and old findings of each transcript
- [x] `c8c14c05eb894f6f` — accepted: (a, c), the write of a scanned block, lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped
- [x] `c9b58cf7737666b3` — accepted: (b, c), `backfillPass`, the backfill works page by page. Not reproduced on the old build
- [x] `e3714620798a70af` — accepted: (b, c), `claim`, `scanOne`, claim, log row and old findings of each transcript
- [x] `e545204223edc08d` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `f0ab461b0d3ea896` — accepted: (c), `drain`, the fingerprint key is read per pass: a key that outlives a pass could be older than the one other servers use. On the old build seen in the scenario run only
- [x] `f1a8b2691399f4df` — accepted: (c), `loadTranscriptScanConfig`, the repositories of the tree and the secret-file list are read per transcript: a new harness snapshot changes the list without releasing the claimed rows, so sharing would miss files
- [x] `fd5d8feb5a027895` — accepted: (d), `createScanPatterns`, repository and team patterns are loaded once per owner and URLs of a claimed batch; the repeats are other owners or repositories (checked by S-SECRETS-01 step 16b); new hash `489a7d953cd53d3a`

### job session-reextract-tick

- [x] `06965cc464eb4330` — accepted: (c), `reextractTree`, one transaction per tree, models are registered and costs recomputed once per tree; the repeats are other trees (checked by S-INGEST-02 step 15b)
- [x] `0794d0651d5a54eb` — accepted: (c), `reextractTree`, one transaction per tree, models are registered and costs recomputed once per tree; the repeats are other trees (checked by S-INGEST-02 step 15b)
- [x] `0ac347e961afc202` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `28f9e9a5d6092bab` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `2b1589b8a9219b5c` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `35976c3a65c16dff` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `460e0d171df07e53` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `47f4d85c9a043a81` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list
- [x] `4d7dc4bfb31d3b7f` — accepted: (c), `reextractTree`, one transaction per tree, models are registered and costs recomputed once per tree; the repeats are other trees (checked by S-INGEST-02 step 15b)
- [x] `591928ee450fa4d2` — accepted: (b, c), `SessionReextractService`, one tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty
- [x] `60a399657fcb25e2` — accepted: (c), `reextractTree`, one transaction per tree, models are registered and costs recomputed once per tree; the repeats are other trees (checked by S-INGEST-02 step 15b)
- [x] `68d82bba466a8ffe` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `70332f41528c15e3` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `75b5c5a35af8a8eb` — accepted: (c), `writeClaudeDerived`, cause statistics use only the links of the session itself, and the scopes and thresholds depend on the user of each log; one value per tree would change stored data
- [x] `784ff4c1b15d0ceb` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `89bd028072417187` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `8b37c3c149247e59` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `931fd8c6dad6008a` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `b17fde134d1b898f` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time; new hash `295f2d5eaf550d23`
- [x] `b5599c37b7ebbd17` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `b9d45d417420e78a` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `ba006ec5553f0a12` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `bee5b8972001f28c` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `c46d82d6a0a5914c` — accepted: (c), `writeClaudeDerived`, cause statistics use only the links of the session itself, and the scopes and thresholds depend on the user of each log; one value per tree would change stored data
- [x] `ccc8a9708f199dec` — accepted: (c), `writeClaudeDerived`, cause statistics use only the links of the session itself, and the scopes and thresholds depend on the user of each log; one value per tree would change stored data
- [x] `d2624571edda59c3` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time; new hash `ba36944a3000248f`
- [x] `d2a18d4766450e09` — accepted: (d), `upsertSessionCauseStatsRow`, cause statistics are written per scope: the user and each team have their own threshold
- [x] `dcd961273faf9ba8` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `dfdc796207f2135d` — accepted: (c), `reextractTree`, one transaction per tree, models are registered and costs recomputed once per tree; the repeats are other trees (checked by S-INGEST-02 step 15b)
- [x] `e0834081aa0c5003` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `e545204223edc08d` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `eb048f717bcaf232` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time
- [x] `ef14f5c825b6ce12` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `f31e11081b1ac9d2` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `f4e60d13da5744cf` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list
- [x] `fdf0e1ef2022d300` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time

### job session-retention-tick

- [x] `53789b7a0f77acf7` — accepted: (a), `purgePats`, the token policy is read again before tokens are deleted, because deletion cannot be undone

### job tool-usage-rebuild-tick

- [x] `10cdccee1849e25a` — accepted: (d), `drainOnce`, the monitored tools are resolved once per user and repository URL of a batch; the repeats are other users or repositories (checked by S-REPO-17 step 10)
- [x] `615f33676d88352c` — accepted: (c), the transaction of a tree, `writeToolWrapStatus`, lock, rewrite and wrapper status per tree: a failing tree must not stop the others
- [x] `7765d18bf3337970` — accepted: (b, c), `claimTrees`, claim of a batch, and a last query that finds nothing left
- [x] `7a68e39c6e7a892f` — accepted: (c), the transaction of a tree, `writeToolWrapStatus`, lock, rewrite and wrapper status per tree: a failing tree must not stop the others
- [x] `9e2d613b06b4d754` — accepted: (c), the transaction of a tree, sessions, repositories and logs are read inside the transaction of their tree; reading them earlier could restore rows of a session deleted meanwhile
- [x] `b52ea0f837646e08` — accepted: (c), the transaction of a tree, `writeToolWrapStatus`, lock, rewrite and wrapper status per tree: a failing tree must not stop the others
- [x] `b9d45d417420e78a` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `c47c6b2df496258c` — accepted: (b, c), `claimTrees`, claim of a batch, and a last query that finds nothing left
- [x] `e3d83ad2407347dc` — accepted: (d), `drainOnce`, the monitored tools are resolved once per user and repository URL of a batch; the repeats are other users or repositories (checked by S-REPO-17 step 10)
- [x] `e545204223edc08d` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `f77fb204be828554` — accepted: (b, c), `claimTrees`, claim of a batch, and a last query that finds nothing left
- [x] `fb28ba89731145ae` — accepted: (c), the transaction of a tree, sessions, repositories and logs are read inside the transaction of their tree; reading them earlier could restore rows of a session deleted meanwhile
- [x] `fe6213374bc5d782` — accepted: (c), the transaction of a tree, sessions, repositories and logs are read inside the transaction of their tree; reading them earlier could restore rows of a session deleted meanwhile

### job upload-queue-tick

- [x] `37ec5f0701e0ff05` — accepted: (b, c), the claim of the upload queue, one upload per claim: leases, the order of appends and the choice of the newest full upload depend on it
- [x] `7a96f7104cd1ff0f` — accepted: (b, c), the claim of the upload queue, one upload per claim: leases, the order of appends and the choice of the newest full upload depend on it
- [x] `9afa4300d2a7060f` — accepted: (b, c), the claim of the upload queue, one upload per claim: leases, the order of appends and the choice of the newest full upload depend on it

### upload artisyn

- [x] `0cb613c6dbb2e758` — fixed: S-INGEST-02 step 10
- [x] `2b1589b8a9219b5c` — accepted: (c), `writeOkfNodeAccess`, oKF access is written per session: one transcript in memory at a time
- [x] `460e0d171df07e53` — fixed: S-REPO-16 step 6a
- [x] `4e577a070bdc69ac` — fixed: S-INGEST-02 step 15b, S-REPO-16 step 6a
- [x] `615f33676d88352c` — accepted: (c), `lockAndUpsertSession`, locks of separate transactions
- [x] `70332f41528c15e3` — fixed: S-INGEST-02 step 15b
- [x] `784ff4c1b15d0ceb` — accepted: (c), `writeOkfNodeAccess`, oKF access is written per session: one transcript in memory at a time
- [x] `94d96dcc49fc81cc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list
- [x] `b17fde134d1b898f` — fixed: S-INGEST-02 step 15b
- [x] `b9d45d417420e78a` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `ba006ec5553f0a12` — fixed: S-INGEST-02 step 15b, S-REPO-16 step 6a
- [x] `d2624571edda59c3` — fixed: S-INGEST-02 step 15b
- [x] `e0834081aa0c5003` — accepted: (c), `writeOkfNodeAccess`, oKF access is written per session: one transcript in memory at a time
- [x] `e545204223edc08d` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded
- [x] `ef14f5c825b6ce12` — fixed: S-REPO-16 step 6a
- [x] `f2fc64dfaae6b6d8` — accepted: (a, c), `lockAndUpsertSession`, deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction
- [x] `f4e60d13da5744cf` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list

### upload claude

- [x] `51a5acb9a7659ba9` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `615f33676d88352c` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `a09b0f76e71b25a4` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `acb0240f3e148836` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `c46d82d6a0a5914c` — fixed: S-REPO-16 step 6a
- [x] `dcd961273faf9ba8` — accepted: (a), `readTreeEditSha`, the edit hash must be read under the same lock as the statistics it describes
- [x] `f2fc64dfaae6b6d8` — accepted: (a, c), `lockAndUpsertSession`, deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction

### upload claude-otel

- [x] `f2fc64dfaae6b6d8` — accepted: (a, c), `lockAndUpsertSession`, deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction

### upload claude-subagent

- [x] `057fb54962a44e4f` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `51a5acb9a7659ba9` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `615f33676d88352c` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `7c74c9759817303c` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `acb0240f3e148836` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing
- [x] `dcd961273faf9ba8` — accepted: (a), `readTreeEditSha`, the edit hash must be read under the same lock as the statistics it describes
- [x] `f2fc64dfaae6b6d8` — accepted: (a, c), `lockAndUpsertSession`, deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction

## Found by the runs of this task

Not in the first list: hashes of queries that this task changed, and findings that the first workload did
not reach. "Old too" means that the old build gives the finding as well.

### api GET /api/v1/otel/live

- [x] `1116d57894a5333f` — fixed: S-OTEL-02 step FR-1. Old too
- [x] `65b93ca0b2bff753` — fixed: S-OTEL-02 step FR-1. Old too
- [x] `dbf8812d9cf4aeea` — fixed: S-OTEL-02 step FR-1. Old too

### api GET /api/v1/repositories/:repoId/otel/facts

- [x] `82d29f04a68b9f56` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Old too
- [x] `a9a3b9ae49168b2b` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Old too

### api GET /api/v1/teams/:teamId/otel/facts

- [x] `49f9a35d0356c852` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Old too
- [x] `60748f52bac0d24c` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Old too
- [x] `b0c1f153530a45a4` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Old too
- [x] `b3618af3527ccc38` — accepted: (d), the reader of `otel/facts`, the same aggregate for the current and the previous period, with different filters. Old too

### api GET /api/v1/repositories/:repoId/reports/executive-summary

- [x] `8a97a10c2b15b545` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period. Old too
- [x] `4d029163303a13b8` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period. Old too
- [x] `027885237e7aee35` — accepted: (d), the reader of `reports/executive-summary`, the report is computed for the current and the previous period. Old too

### api GET /api/v1/repositories/:repoId/settings

- [x] `8dac91e4b0054227` — fixed: contract F14-settings-team and F14-settings. Old too
- [x] `cabd63da0cb40932` — fixed: contract F14-settings-team and F14-settings. Old too

### api GET /api/v1/repositories/:repoId/spend

- [x] `96fd8f9ac76bd4cd` — accepted: (d), the spend service, spend of the period shown and of the previous one. Old too
- [x] `b86b8c983bf03756` — accepted: (d), the spend service, spend of the period shown and of the previous one. Old too
- [x] `1aebadf435f75c47` — accepted: (d), the spend service, spend of the period shown and of the previous one. Old too

### upload artisyn

- [x] `a4dd406b4027a2a3` — fixed: S-HOOK-09 (OKF and external snapshots of one upload), S-REPO-16. Old too
- [x] `47f4d85c9a043a81` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `5c6525bde1aa35bc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `353314dd4d7d6fff` — accepted: (d), `upsertRepoCodeInventory`, `upsertHarnessElements`, code inventory and harness elements of each repository linked to the log. Old too
- [x] `5e47711be7d33fa9` — accepted: (d), `upsertRepoCodeInventory`, `upsertHarnessElements`, code inventory and harness elements of each repository linked to the log. Old too
- [x] `4a45d511ebb1fdbf` — accepted: (d), `upsertRepoCodeInventory`, `upsertHarnessElements`, code inventory and harness elements of each repository linked to the log. Old too
- [x] `9a6b3ca09a94f492` — accepted: (d), `upsertRepoCodeInventory`, `upsertHarnessElements`, code inventory and harness elements of each repository linked to the log. Old too
- [x] `aceaa0c9bbde4c4e` — accepted: (d), `storeAndBindOkfExternalSnapshots`, one row per external knowledge base of the upload; which one is bound depends on those before it. Old too
- [x] `e6e972edf285c9e1` — accepted: (d), `storeAndBindOkfExternalSnapshots`, one row per external knowledge base of the upload; which one is bound depends on those before it. Old too

### upload claude

- [x] `94d96dcc49fc81cc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `f4e60d13da5744cf` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `47f4d85c9a043a81` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `5c6525bde1aa35bc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `3d48639da39816cd` — accepted: (d), `upsertSessionCauseStatsRow`, cause statistics are written per scope: the user and each team have their own threshold. Old too
- [x] `b9d45d417420e78a` — accepted: (c), `LogBodyReader`, a stored body is read block by block, to keep memory bounded. Old too
- [x] `72fbab1c8f4643a3` — accepted: (c), `LogBodyWriter`, a body is written block by block, to keep memory bounded. Old too
- [x] `ae1dfdf1b4bccd42` — accepted: (d), `recordMeasurement`, the drop of superseded uploads, one row for this upload, one insert for the older uploads it replaced. Old too

### upload claude-subagent

- [x] `4c51ceca65a485cf` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `df7775fd2f9a30e3` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `a09b0f76e71b25a4` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `94d96dcc49fc81cc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `f4e60d13da5744cf` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `47f4d85c9a043a81` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `5c6525bde1aa35bc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too

### upload tool-calls

- [x] `staged-upload` — accepted: (a, c), `digestStagedBody` before `spoolUpload`, the first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file. Old too
- [x] `51a5acb9a7659ba9` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `615f33676d88352c` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `a09b0f76e71b25a4` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `acb0240f3e148836` — accepted: (a, c), `lockAndUpsertSession`, tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing. Old too
- [x] `f2fc64dfaae6b6d8` — accepted: (a, c), `lockAndUpsertSession`, deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction. Old too

### job otel-projection-tick

- [x] `ab115232daedc9a7` — accepted: (c), `applyOtelLines`, freshness of totals and buckets: checked for each chunk until one found them fresh or rebuilt them, because an older server may have written the rows; replaces `03c81524a478733b`
- [x] `87d29678c43988b3` — accepted: (c), `applyOtelLines`, one apply per chunk: `seq` and the kinds of change depend on it; replaces `6801e03d231dd03a`
- [x] `1df792a61821eb83` — accepted: (c), `evaluateRootSessionRules`, session rules are evaluated per root, inside its transaction and under its own lock. Old too
- [x] `615f33676d88352c` — accepted: (c), `evaluateRootSessionRules`, session rules are evaluated per root, inside its transaction and under its own lock. Old too
- [x] `94cf2d083ac0ffbb` — accepted: (c), `evaluateRootSessionRules`, session rules are evaluated per root, inside its transaction and under its own lock
- [x] `e4f8a280f9b0aab6` — accepted: (c), `evaluateRootSessionRules`, session rules are evaluated per root, inside its transaction and under its own lock. Old too

### job session-reextract-tick

- [x] `453f7a4e74170d74` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a)
- [x] `4e577a070bdc69ac` — accepted: (c), `reextractTree`, one transaction per tree, edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees (checked by S-INGEST-02 step 15b, S-REPO-16 step 6a). Old too
- [x] `e5ac45b3ac228385` — accepted: (c), `writeClaudeDerived`, cause statistics use only the links of the session itself, and the scopes and thresholds depend on the user of each log; one value per tree would change stored data. Old too
- [x] `01b7c8c9d8ce37ea` — accepted: (b, c), `SessionReextractService`, one tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty. Old too
- [x] `40f5303dcf6dc7d5` — accepted: (b, c), `SessionReextractService`, one tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty. Old too
- [x] `51a5acb9a7659ba9` — accepted: (b, c), `SessionReextractService`, one tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty. Old too
- [x] `fb28ba89731145ae` — accepted: (b, c), `SessionReextractService`, one tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty. Old too
- [x] `36ff8ab6e09d37a8` — accepted: (b, c), `SessionReextractService`, one tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty. Old too
- [x] `295f2d5eaf550d23` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time; replaces `b17fde134d1b898f`
- [x] `ba36944a3000248f` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time; replaces `d2624571edda59c3`
- [x] `a59a5a0f33e1ef86` — accepted: (c), `writeClaudeDerived`, derived rows are written per transcript: one transcript in memory at a time. Old too
- [x] `94d96dcc49fc81cc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `5c6525bde1aa35bc` — accepted: (d), `replaceSessionFileStats`, file statistics are deleted and written per scope: the user and each team have their own category list. Old too
- [x] `3d48639da39816cd` — accepted: (d), `upsertSessionCauseStatsRow`, cause statistics are written per scope: the user and each team have their own threshold. Old too

### job tool-usage-rebuild-tick

- [x] `bad4e81f2119e850` — accepted: (c), the transaction of a tree, `writeToolWrapStatus`, lock, rewrite and wrapper status per tree: a failing tree must not stop the others
- [x] `bb6fec7b3ff50943` — accepted: (c), the transaction of a tree, `writeToolWrapStatus`, lock, rewrite and wrapper status per tree: a failing tree must not stop the others

### job secret-scan-tick

- [x] `489a7d953cd53d3a` — accepted: (d), `createScanPatterns`, repository and team patterns are loaded once per owner and URLs of a claimed batch; the repeats are other owners or repositories (checked by S-SECRETS-01 step 16b); replaces `fd5d8feb5a027895`
- [x] `c6980f5e24c56c52` — accepted: (a, c), the write of a scanned block, lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped. Old too
- [x] `d44db059a52eadef` — accepted: (a, c), the write of a scanned block, lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped. Old too

### job budget-threshold-tick

- [x] `47350dad64bf0dda` — accepted: (d), `resolveScopeRows`, the rows of a scope are resolved once per tick for all its budgets; the repeats are other scopes (checked by S-BUDG-01 step 9). Old too
- [x] `95555fd0a6f22942` — accepted: (d), `resolveScopeRows`, the rows of a scope are resolved once per tick for all its budgets; the repeats are other scopes (checked by S-BUDG-01 step 9). Old too
- [x] `1aebadf435f75c47` — accepted: (c), `tick`, `recordCrossings`, period, spend, notices and events per budget: a failing budget must not stop the notices of others. Old too
- [x] `0e94d48a8c9890f8` — accepted: (c), `tick`, `recordCrossings`, period, spend, notices and events per budget: a failing budget must not stop the notices of others. Old too
- [x] `4869b250b9db243b` — accepted: (c), `tick`, `recordCrossings`, period, spend, notices and events per budget: a failing budget must not stop the notices of others. Old too

## SQL shapes

- `00c1bf63a37443a9`

  ```sql
  DELETE FROM secret_findings WHERE log_id = ?
  ```

- `03c81524a478733b`

  ```sql
  SELECT transcript_seq, (rt_last_at IS NOT NULL) AS has_realtime, (SELECT t.seq FROM otel_session_totals t WHERE t.session_id = ?) AS totals_seq, (SELECT b.seq FROM otel_cost_buckets b WHERE b.session_id = ? ORDER BY b.seq DESC LIMIT ?) AS bucket_seq FROM otel_session_state WHERE session_id = ?
  ```

- `0570ff812b701e4e`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … log_type = ? JOIN log_repositories lr ON lr.log_id = al.id JOIN repositories r ON r.id = lr.repo_id ORDER BY r.repo_url, r.user_id
  ```

- `057fb54962a44e4f`

  ```sql
  insert into "sessions" ("id", "session_id", "parent_session_id", "workflow_run_id", "agent_description", "workflow_phase", "deleted", "harness_snapshot_id", "okf_snapshot_id", "tool_usage_version", "okf_extract_version", "okf_events_truncated") VALUES (…) on conflict ("session_id … on_id" = excluded.parent_session_id, "agent_description" = excluded.agent_description, "deleted" = sessions.deleted returning "id"
  ```

- `06965cc464eb4330`

  ```sql
  INSERT INTO model_pricing_meta (model_id, first_seen_at) SELECT v.model_id, now() FROM (VALUES (…)) AS v(model_id) WHERE NOT EXISTS (SELECT ? FROM model_pricing mp WHERE mp.model_id = v.model_id AND mp.effective_from <= CURRENT_DATE) ON CONFLICT (model_id) DO NOTHING
  ```

- `0794d0651d5a54eb`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … GEXP_REPLACE(COALESCE(ss.model, ?), ?, ?) ORDER BY model_id, effective_from DESC) p ON true WHERE ss.session_id = ANY(?::bigint[])
  ```

- `08114c3a77888d90`

  ```sql
  INSERT INTO otel_spans (session_id, trace_id, span_id, parent_span_id, name, start_time, end_time, request_id, agent_id, query_source, context, attributes, cost_usd_micros, rollup_cost_usd_micros, source_mask, first_seq, seq, change_kind) SELECT ?, r.trace_id, r.span_id, r.parent … ributes, EXCLUDED.cost_usd_micros) OR (otel_spans.source_mask | EXCLUDED.source_mask) <> otel_spans.source_mask RETURNING trace_id
  ```

- `0ac347e961afc202`

  ```sql
  delete from "session_request_ids" where "session_request_ids"."session_id" = ?
  ```

- `0cb613c6dbb2e758`

  ```sql
  select "repo_id" from "log_repositories" where "log_repositories"."log_id" = ?
  ```

- `0ce190813af9558d`

  ```sql
  WITH RECURSIVE scoped_roots AS (SELECT DISTINCT s.id, l.user_id FROM sessions s INNER JOIN logs l ON l.session_id = s.id AND l.log_type = ? INNER JOIN log_repositories lr ON lr.log_id = l.id WHERE lr.repo_id = ANY(?::int[]) AND s.deleted = false AND l.start_time <= ?), descendant … ens, (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `10cdccee1849e25a`

  ```sql
  select "repo_tool_monitor_config"."config" from "repo_tool_monitor_config" inner join "repositories" on "repositories"."id" = "repo_tool_monitor_config"."repo_id" where ("repositories"."user_id" = ? and "repositories"."repo_url" = ?)
  ```

- `1116d57894a5333f`

  ```sql
  SELECT tr.id FROM team_repositories tr WHERE tr.team_id = ? AND (tr.session_policy = ? OR EXISTS (SELECT ? FROM team_repository_session_rules r WHERE r.team_repository_id = tr.id)) ORDER BY tr.id
  ```

- `154aa149e773310a`

  ```sql
  SELECT s.id AS session_row_id, l.start_time AS start_time, u.email AS user_email, l.git_branch AS branch, ss.model AS model, ss.lines_changed AS lines_changed, ss.work_time_ms AS work_time_ms, ss.input_tokens AS input_tokens, ss.output_tokens AS output_tokens, ss.cache_read_token … ository_session_matches hide_match WHERE hide_match.team_repository_id = hide_link.id AND hide_match.session_id = l.session_id))))
  ```

- `16e6bafdf679e50e`

  ```sql
  WITH RECURSIVE sp AS (SELECT trace_id, span_id, parent_span_id, cost_usd_micros FROM otel_spans WHERE session_id = ? AND trace_id IN (SELECT jsonb_array_elements_text(?::jsonb))), walk AS (SELECT trace_id, span_id AS anc_id, span_id AS cur_id, cost_usd_micros, ? AS depth FROM sp  …  AND s.span_id = roll.anc_id AND s.rollup_cost_usd_micros IS DISTINCT FROM roll.rollup RETURNING (s.first_seq = ?) AS inserted_now
  ```

- `19176d1dae89d092`

  ```sql
  SELECT body_rev::text AS body_rev FROM logs WHERE id = ?
  ```

- `1d68cb470f35e000`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.user_id WHE …  fb_roots JOIN root_repos rr ON rr.id = fb_roots.session_id LEFT JOIN otel_session_state st ON st.session_id = fb_roots.session_id
  ```

- `2313c39a3ab1602c`

  ```sql
  SELECT (SELECT COUNT(*) FROM otel_calls WHERE session_id = ? AND seq > ? AND change_kind = ?) + (SELECT COUNT(*) FROM otel_spans WHERE session_id = ? AND seq > ? AND change_kind = ?) AS fills
  ```

- `2642f77864555f3e`

  ```sql
  SELECT deleted FROM sessions WHERE id = ?
  ```

- `28f9e9a5d6092bab`

  ```sql
  insert into "session_call_tokens" ("session_id", "calls", "updated_at") VALUES (…) on conflict ("session_id") do update set "calls" = ?, "updated_at" = ?
  ```

- `2b1589b8a9219b5c`

  ```sql
  delete from "session_okf_access" where "session_okf_access"."session_id" = ?
  ```

- `2c1bbabbdf2e4cd2`

  ```sql
  SELECT session_id, user_id, seq, transcript_seq, otel_hook_version, has_spans, has_provisional, rt_last_at, chunk_last_at, rt_gap_at, rt_receiver_id, rt_batch_seq, created_at, plan, seat_type, provider, custom_base_url, account_event_at FROM otel_session_state WHERE session_id = ? FOR UPDATE
  ```

- `35976c3a65c16dff`

  ```sql
  insert into "session_request_ids" ("session_id", "request_id", "call_at", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_5m_tokens", "cache_write_1h_tokens", "input_tokens_fast", "output_tokens_fast", "web_search_requests") VALUES (…) on conflict do nothing
  ```

- `366ad22fbd155820`

  ```sql
  WITH RECURSIVE scoped_roots AS (SELECT DISTINCT s.id, l.user_id FROM sessions s INNER JOIN logs l ON l.session_id = s.id AND l.log_type = ? INNER JOIN log_repositories lr ON lr.log_id = l.id WHERE lr.repo_id = ANY(?::int[]) AND s.deleted = false AND l.start_time <= ? AND l.user_i … ens, (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `37ec5f0701e0ff05`

  ```sql
  UPDATE upload_queue SET status = ?, updated_at = now() WHERE id = ? RETURNING *
  ```

- `39eb564731b8c365`

  ```sql
  INSERT INTO secret_scan_state (log_id, session_id) SELECT l.id, l.session_id FROM logs l JOIN sessions s ON s.id = l.session_id AND NOT s.deleted WHERE l.id = ANY(?::int[]) ON CONFLICT (log_id) DO NOTHING
  ```

- `3ed4a31507216ed3`

  ```sql
  INSERT INTO otel_calls (session_id, call_key, request_id, query_source, model, claude_code_version, prompt_id, agent_id, event_time, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_micros, cache_write_5m_tokens, cache_write_1h_tokens, effort, speed, s … re, provisional = EXCLUDED.provisional, source_mask = EXCLUDED.source_mask, seq = EXCLUDED.seq, change_kind = EXCLUDED.change_kind
  ```

- `42659d9f8bd041b8`

  ```sql
  SELECT log_id FROM secret_scan_state WHERE log_id = ? AND lease_until = ?::timestamptz FOR UPDATE
  ```

- `460e0d171df07e53`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … snapshot_id WHERE s.okf_snapshot_id IS NOT NULL AND os.user_id IN (SELECT l.user_id FROM logs l WHERE l.session_id = s.id) LIMIT ?
  ```

- `471dc08f23621cac`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … rt_id) start_id AS id, cur_id AS top_id FROM ancestor_walk ORDER BY start_id, depth DESC, cur_id) SELECT top_id FROM top_ancestors
  ```

- `47f4d85c9a043a81`

  ```sql
  INSERT INTO session_file_stats (session_id, category_name, file_count, byte_count, user_id) VALUES (…) ON CONFLICT (session_id, category_name, user_id) WHERE user_id IS NOT NULL DO UPDATE SET file_count = excluded.file_count, byte_count = excluded.byte_count
  ```

- `4d1466a2c85964e9`

  ```sql
  SELECT count(*)::int AS n FROM session_tags WHERE session_id = ? AND source = ?
  ```

- `4d7dc4bfb31d3b7f`

  ```sql
  insert into "session_costs" ("session_id", "model_id", "price_date", "pricing_effective_from", "pricing_source", "cost", "cost_input", "cost_output", "cost_cache_read", "cost_cache_write_5m", "cost_cache_write_1h", "cost_web_search", "cost_fast_surcharge", "cost_tier_delta", "una …  = excluded.cost_tier_delta, "unavailable_reason" = excluded.unavailable_reason, "stale" = ?, "computed_at" = excluded.computed_at
  ```

- `4e577a070bdc69ac`

  ```sql
  WITH RECURSIVE descendant_sessions AS (SELECT id, session_id, parent_session_id, id AS root_id, ? AS depth FROM sessions WHERE id = ANY(?::bigint[]) UNION ALL SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + ? FROM sessions s JOIN descendant_sessions d ON s.parent_session_id = d.session_id WHERE d.depth < ? AND s.deleted = false) SELECT id, root_id FROM descendant_sessions WHERE depth > ?
  ```

- `51a5acb9a7659ba9`

  ```sql
  WITH RECURSIVE walk AS (SELECT ?::varchar AS cur, ? AS depth UNION ALL SELECT s.parent_session_id, w.depth + ? FROM walk w JOIN sessions s ON s.session_id = w.cur WHERE s.parent_session_id IS NOT NULL AND w.depth < ?) SELECT pg_advisory_xact_lock(hashtextextended(? || cur, ?)) FROM (SELECT cur FROM walk ORDER BY depth DESC LIMIT ?) top
  ```

- `53789b7a0f77acf7`

  ```sql
  select "value" from "server_settings" where "server_settings"."key" = ? limit ?
  ```

- `54af960b247f8793`

  ```sql
  SELECT hs.body -> ? AS rules, s.session_id FROM repositories r JOIN log_repositories lr ON lr.repo_id = r.id JOIN logs l ON l.id = lr.log_id AND l.log_type = ? JOIN sessions s ON s.id = l.session_id JOIN harness_snapshots hs ON hs.user_id = r.user_id AND hs.snapshot_id = s.harness_snapshot_id WHERE r.user_id = ? AND r.repo_url = ? AND jsonb_typeof(hs.body -> ?) = ? ORDER BY hs.created_at DESC, hs.id DESC LIMIT ?
  ```

- `591928ee450fa4d2`

  ```sql
  SELECT q.session_pk, s.session_id, s.deleted FROM session_reextract_queue q JOIN sessions s ON s.id = q.session_pk WHERE q.session_pk <> ALL(?::int[]) ORDER BY q.requested_at ASC LIMIT ?
  ```

- `5a4467cef862cfd4`

  ```sql
  UPDATE log_blocks SET gz = ?, gz_crc32 = ?, gz_text_bytes = ? WHERE log_id = ? AND block_no = ?
  ```

- `60a399657fcb25e2`

  ```sql
  delete from "session_effort_costs" where "session_effort_costs"."session_id" in (?…)
  ```

- `615f33676d88352c`

  ```sql
  SELECT pg_advisory_xact_lock(hashtextextended(?…))
  ```

- `62a2bb2c79a79f2c`

  ```sql
  SELECT id FROM logs WHERE log_type IN (?…) AND id > ? ORDER BY id LIMIT ?
  ```

- `65b93ca0b2bff753`

  ```sql
  select "user_id" from "team_members" where ("team_members"."team_id" = ? and "team_members"."disclosure_acknowledged_at" is not null)
  ```

- `665f3bda903ade3f`

  ```sql
  SELECT DISTINCT r.id FROM repositories r INNER JOIN team_members tm ON tm.user_id = r.user_id AND tm.team_id = ? WHERE r.repo_url IN (SELECT tr.repo_url FROM team_repositories tr WHERE tr.team_id = ?)
  ```

- `6801e03d231dd03a`

  ```sql
  UPDATE otel_session_state SET seq = ?, has_spans = has_spans OR ?, has_provisional = has_provisional OR ?, otel_hook_version = ?, rt_last_at = CASE WHEN ? THEN now() ELSE rt_last_at END, plan = ?, seat_type = ?, provider = ?, custom_base_url = ?, account_event_at = ?::timestamptz WHERE session_id = ?
  ```

- `68d82bba466a8ffe`

  ```sql
  UPDATE logs SET stats_edit_sha256 = ? WHERE id = ?
  ```

- `6b1a3a2468bbd2dd`

  ```sql
  UPDATE secret_scan_state SET pending = ?, config_key = ?, scanned_body_rev = ?::bigint, rule_set_version = ?, fp_key_id = ?, lines_scanned = ?, open_tool_uses = ?::jsonb, has_git_status = has_git_status OR ?, lease_until = NULL, attempts = ?, last_error = NULL, scanned_at = now() WHERE log_id = ? RETURNING lease_until::text AS lease
  ```

- `6d4d97d41f020799`

  ```sql
  SELECT (CASE WHEN l.body IS NULL THEN COALESCE((SELECT lb.first_line + lb.line_count FROM log_blocks lb WHERE lb.log_id = l.id AND lb.block_no = l.body_block_count - ?), ?) WHEN jsonb_typeof(l.body) = ? THEN jsonb_array_length(l.body) END) AS "lineCount" FROM logs l WHERE l.id = ?
  ```

- `6d74c28d1c2182da`

  ```sql
  INSERT INTO session_tags (session_id, key, value, source) SELECT ?, p.pair->>?, p.pair->>?, ? FROM jsonb_array_elements(?::jsonb) WITH ORDINALITY AS p(pair, ord) WHERE EXISTS (SELECT ? FROM sessions s WHERE s.id = ? AND s.deleted = false) AND NOT EXISTS (SELECT ? FROM session_tag … pair->>? AND t.value = p.pair->>? AND t.source = ?) ORDER BY p.ord LIMIT ? ON CONFLICT (session_id, key, value, source) DO NOTHING
  ```

- `6d7c0bd237ec0422`

  ```sql
  INSERT INTO otel_session_totals (session_id, calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, first_call_at, last_call_at, seq) SELECT ?, COUNT(*)::int, COALESCE(SUM(cost_usd_micros), ?)::bigint, COALESCE(SUM(input_tokens), ?)::bigint, C … irst_call_at = EXCLUDED.first_call_at, last_call_at = EXCLUDED.last_call_at, seq = GREATEST(otel_session_totals.seq, EXCLUDED.seq)
  ```

- `70332f41528c15e3`

  ```sql
  insert into "session_changed_paths" ("session_id", "path_key", "raw_path", "rel_path", "rel_path_key", "folder", "folder_key", "top_module_key", "depth", "file_kind", "extension", "outside_repo", "change_kind", "edit_calls", "diff_covered_calls", "lines_added", "lines_removed") VALUES (…)
  ```

- `70f0bbe6eb405c80`

  ```sql
  WITH RECURSIVE descendant_sessions AS (SELECT id, session_id, parent_session_id, id AS root_id, ? AS depth FROM sessions WHERE id = ANY(?::bigint[]) UNION ALL SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + ? FROM sessions s JOIN descendant_sessions d ON s.pa … total, tm.root_counted, tm.descendant_count FROM tree_costs tc LEFT JOIN session_tree_metrics tm ON tm.root_id = tc.session_row_id
  ```

- `741555bfc6167668`

  ```sql
  select "threshold" from "budget_notices" where ("budget_notices"."budget_id" = ? and "budget_notices"."period_start" = ?)
  ```

- `74709846aebd98b6`

  ```sql
  WITH RECURSIVE descendant_sessions AS (SELECT id, session_id, parent_session_id, id AS root_id, ? AS depth FROM sessions WHERE id = ANY(?::bigint[]) UNION ALL SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + ? FROM sessions s JOIN descendant_sessions d ON s.pa … ELECT id FROM descendant_sessions) AND lo.otel_projection_version IS NULL) THEN NULL ELSE st.rt_gap_at END WHERE st.session_id = ?
  ```

- `75b5c5a35af8a8eb`

  ```sql
  select "repositories"."repo_url" from "repositories" inner join "log_repositories" on "log_repositories"."repo_id" = "repositories"."id" inner join "logs" on "logs"."id" = "log_repositories"."log_id" where "logs"."session_id" = ?
  ```

- `7765d18bf3337970`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … r_id AS top_id FROM ancestor_walk ORDER BY start_id, depth DESC, cur_id) SELECT DISTINCT top_id FROM top_ancestors ORDER BY top_id
  ```

- `784015276cb96e18`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.user_id WHE … ens, (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `784ff4c1b15d0ceb`

  ```sql
  insert into "session_okf_access" ("id", "session_id", "path_key", "op", "after_own_edit", "bytes", "calls", "seq", "ranged_calls", "ranged_bytes", "search_hits") VALUES (…) on conflict ("session_id", "path_key", "op", "after_own_edit") do update set "bytes" = excluded.bytes, "cal … excluded.seq, "ranged_calls" = excluded.ranged_calls, "ranged_bytes" = excluded.ranged_bytes, "search_hits" = excluded.search_hits
  ```

- `7a4393af007db10c`

  ```sql
  WITH target AS (SELECT to_timestamp((floor(extract(epoch FROM event_time) / ?) * ?)::double precision) AS bucket_start, structure, COALESCE(query_source, ?) AS query_source, COALESCE(model, ?) AS model, COALESCE(claude_code_version, ?) AS cc_version, COALESCE(skill_name, ?) AS sk … CLUDED.cache_read_tokens, cache_write_tokens = EXCLUDED.cache_write_tokens, seq = EXCLUDED.seq, change_kind = EXCLUDED.change_kind
  ```

- `7a68e39c6e7a892f`

  ```sql
  insert into "session_tool_usage" ("id", "session_id", "channel", "tool", "call_count", "first_call_at", "last_call_at", "has_wrapper_data", "aggregates", "calls", "outputs") VALUES (…)
  ```

- `7a96f7104cd1ff0f`

  ```sql
  SELECT id, user_id, session_id, log_type, start_line FROM upload_queue WHERE status = ? AND (attempts = ? OR updated_at <= now() - make_interval(secs => attempts * ?)) AND (start_line IS NULL OR NOT EXISTS (SELECT ? FROM upload_queue o WHERE o.user_id = upload_queue.user_id AND o …  AND (o.received_at, o.id) < (upload_queue.received_at, upload_queue.id))) ORDER BY received_at ASC LIMIT ? FOR UPDATE SKIP LOCKED
  ```

- `7b02796435c709f2`

  ```sql
  INSERT INTO "auth_sessions" (sess, expire, sid) SELECT ?, to_timestamp(?), ? ON CONFLICT (sid) DO UPDATE SET sess=?, expire=to_timestamp(?) RETURNING sid
  ```

- `7c74c9759817303c`

  ```sql
  insert into "sessions" ("id", "session_id", "parent_session_id", "workflow_run_id", "agent_description", "workflow_phase", "deleted", "harness_snapshot_id", "okf_snapshot_id", "tool_usage_version", "okf_extract_version", "okf_events_truncated") VALUES (…) on conflict ("session_id … description" = excluded.agent_description, "workflow_phase" = excluded.workflow_phase, "deleted" = sessions.deleted returning "id"
  ```

- `80ec05dc3684c2a2`

  ```sql
  WITH RECURSIVE scoped_roots AS (SELECT DISTINCT s.id, l.user_id FROM sessions s INNER JOIN logs l ON l.session_id = s.id AND l.log_type = ? INNER JOIN log_repositories lr ON lr.log_id = l.id WHERE lr.repo_id = ANY(?::int[]) AND s.deleted = false AND l.start_time <= ? AND l.user_i … ens, (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `855b26b414640ad4`

  ```sql
  SELECT body::text AS text FROM log_blocks WHERE log_id = ? AND block_no = ?
  ```

- `88d06dc0da4b3ca0`

  ```sql
  SELECT block_no AS "blockNo" FROM log_blocks WHERE log_id = ? AND first_line + line_count > ? ORDER BY block_no LIMIT ?
  ```

- `89bd028072417187`

  ```sql
  WITH RECURSIVE ancestors AS (SELECT id, session_id, parent_session_id, ? AS depth FROM sessions WHERE id = ? UNION ALL SELECT p.id, p.session_id, p.parent_session_id, a.depth + ? FROM sessions p JOIN ancestors a ON a.parent_session_id = p.session_id WHERE a.depth < ?), linked AS  … ories r ON r.id = lr.repo_id) SELECT DISTINCT repo_url FROM linked WHERE depth = (SELECT MIN(depth) FROM linked) ORDER BY repo_url
  ```

- `8b37c3c149247e59`

  ```sql
  insert into "session_harness_usage" ("session_id", "kind", "name", "mcp_server", "uses", "input_tokens", "output_tokens", "is_initial") VALUES (…)
  ```

- `8dac91e4b0054227`

  ```sql
  select "teams"."id" from "teams" inner join "team_repositories" on "team_repositories"."team_id" = "teams"."id" left join "team_members" on ("team_members"."team_id" = "teams"."id" and "team_members"."user_id" = ?) where ("team_repositories"."repo_url" = ? and ("teams"."owner_id" = ? or "team_members"."user_id" is not null)) order by "teams"."id" asc limit ?
  ```

- `8e3ea1913a4bea08`

  ```sql
  INSERT INTO otel_cost_buckets (session_id, user_id, bucket_start, structure, query_source, model, cc_version, skill, mcp_server, effort, speed, calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, seq, change_kind) SELECT ?, (SELECT user_id  … okens = otel_cost_buckets.cache_write_tokens + EXCLUDED.cache_write_tokens, seq = EXCLUDED.seq, change_kind = EXCLUDED.change_kind
  ```

- `931fd8c6dad6008a`

  ```sql
  delete from "session_harness_usage" where "session_harness_usage"."session_id" = ?
  ```

- `93e1989b2bc6b3e4`

  ```sql
  select "id", "name", "owner_id", "created_at", "access_mode" from "teams" where "teams"."id" = ?
  ```

- `94d96dcc49fc81cc`

  ```sql
  DELETE FROM session_file_stats WHERE session_id = ? AND team_id = ?
  ```

- `96bd46a2a7404e80`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.user_id WHE …  fb_roots JOIN root_repos rr ON rr.id = fb_roots.session_id LEFT JOIN otel_session_state st ON st.session_id = fb_roots.session_id
  ```

- `96fd8f9ac76bd4cd`

  ```sql
  SELECT b.off, b.ps, b.pe, ((b.pe AT TIME ZONE ?::text)::date - (b.ps AT TIME ZONE ?::text)::date) AS total_days, ((now() AT TIME ZONE ?::text)::date - (b.ps AT TIME ZONE ?::text)::date + ?) AS elapsed_days, round(extract(epoch FROM b.pe - b.ps) / ?) AS total_hours, floor(extract( … IME ZONE ?::text) + (o.off + ?) * interval ?) AT TIME ZONE ?::text AS pe FROM generate_series(?…) AS o(off)) b ORDER BY b.off DESC
  ```

- `9afa4300d2a7060f`

  ```sql
  SELECT id FROM upload_queue WHERE status = ? AND (attempts = ? OR updated_at <= now() - make_interval(secs => attempts * ?)) AND user_id = ? AND session_id = ? AND log_type = ? AND id <> ? AND start_line IS NULL ORDER BY received_at DESC, id DESC LIMIT ? FOR UPDATE SKIP LOCKED
  ```

- `9e2d613b06b4d754`

  ```sql
  SELECT DISTINCT r.id, r.user_id, r.repo_url FROM logs l JOIN log_repositories lr ON lr.log_id = l.id JOIN repositories r ON r.id = lr.repo_id WHERE l.session_id = ? AND l.log_type = ? ORDER BY r.id
  ```

- `9f9d2e0947e4741d`

  ```sql
  SELECT DISTINCT v.team_id, v.version FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id AND tm.user_id = ? JOIN team_secret_pattern_versions v ON v.team_id = tr.team_id AND v.version > ? WHERE tr.repo_url IN (?…) ORDER BY v.team_id
  ```

- `a09b0f76e71b25a4`

  ```sql
  insert into "sessions" ("id", "session_id", "parent_session_id", "workflow_run_id", "agent_description", "workflow_phase", "deleted", "harness_snapshot_id", "okf_snapshot_id", "tool_usage_version", "okf_extract_version", "okf_events_truncated") VALUES (…) on conflict ("session_id") do update set "deleted" = sessions.deleted returning "id"
  ```

- `acb0240f3e148836`

  ```sql
  SELECT owner.user_id FROM (SELECT l.user_id, ? AS prio FROM "logs" l JOIN "sessions" s ON s.id = l.session_id WHERE s.session_id = ? UNION ALL SELECT o.user_id, ? AS prio FROM "logs_otel" o JOIN "sessions" s ON s.id = o.session_id WHERE s.session_id = ? UNION ALL SELECT st.user_i …  st JOIN "sessions" s ON s.id = st.session_id WHERE s.session_id = ? AND st.user_id IS NOT NULL) owner ORDER BY owner.prio LIMIT ?
  ```

- `ad28286616327ea5`

  ```sql
  SELECT s.id AS session_row_id, l.start_time AS start_time, u.email AS user_email, l.git_branch AS branch, ss.model AS model, ss.lines_changed AS lines_changed, ss.work_time_ms AS work_time_ms, ss.input_tokens AS input_tokens, ss.output_tokens AS output_tokens, ss.cache_read_token …  EXISTS (SELECT ? FROM logs cl WHERE cl.session_id = l.session_id AND cl.log_type = ?) AND l.start_time >= ? AND l.start_time <= ?
  ```

- `adc5332de1c18333`

  ```sql
  SELECT b.log_id AS "logId", b.block_no AS "blockNo" FROM log_blocks b WHERE b.gz IS NULL AND NOT EXISTS (SELECT ? FROM unnest(?…) AS k(log_id, block_no) WHERE k.log_id = b.log_id AND k.block_no = b.block_no) ORDER BY b.log_id DESC, b.block_no DESC LIMIT ? FOR UPDATE OF b SKIP LOCKED
  ```

- `af82cd079cacda93`

  ```sql
  WITH target AS (SELECT COALESCE(agent_id, ?) AS agent_key, (array_agg(agent_name ORDER BY event_time DESC) FILTER (WHERE agent_name IS NOT NULL))[?] AS agent_name, COUNT(*)::int AS calls, COALESCE(SUM(cost_usd_micros), ?)::bigint AS cost_usd_micros, COALESCE(SUM(input_tokens), ?) …  first_call_at = EXCLUDED.first_call_at, last_call_at = EXCLUDED.last_call_at, seq = GREATEST(otel_agent_totals.seq, EXCLUDED.seq)
  ```

- `b0926755fa3808a1`

  ```sql
  UPDATE otel_spans s SET cost_usd_micros = c.cost_usd_micros, seq = ?, change_kind = CASE WHEN s.seq = ? THEN s.change_kind ELSE ? END FROM otel_calls c WHERE s.session_id = ? AND s.name = ? AND s.request_id IS NOT NULL AND c.session_id = ? AND c.seq = ? AND c.request_id = s.request_id AND s.cost_usd_micros IS DISTINCT FROM c.cost_usd_micros RETURNING s.trace_id, (s.first_seq = ?) AS inserted_now
  ```

- `b17fde134d1b898f`

  ```sql
  delete from "session_changed_paths" where "session_changed_paths"."session_id" = ?
  ```

- `b49569b6fdd6b815`

  ```sql
  SELECT call_key, request_id, query_source, request_status, structure, provisional, first_seq FROM otel_calls WHERE session_id = ?
  ```

- `b52ea0f837646e08`

  ```sql
  DELETE FROM session_tool_usage WHERE session_id = ANY(?::int[])
  ```

- `b5599c37b7ebbd17`

  ```sql
  insert into "session_tool_stats" ("session_id", "tool_name", "calls", "failures", "unresolved", "duration_covered_calls", "duration_ms_total", "duration_ms_max", "duration_ms_histogram", "duration_by_source", "parallel_batch_calls") VALUES (…)
  ```

- `b6efd4afc1b4a451`

  ```sql
  SELECT t.access_mode, t.owner_id, COALESCE((SELECT array_agg(tm.user_id) FROM team_members tm WHERE tm.team_id = t.id AND tm.disclosure_acknowledged_at IS NOT NULL), ?::int[]) AS acknowledged FROM teams t WHERE t.id = ?
  ```

- `b7dc25ebd9a6d988`

  ```sql
  UPDATE otel_calls c SET structure = r.structure, provisional = r.provisional, seq = ?, change_kind = CASE WHEN c.change_kind = ? THEN ? ELSE ? END FROM jsonb_to_recordset(?::jsonb) AS r(call_key text, structure text, provisional boolean) WHERE c.session_id = ? AND c.call_key = r.call_key
  ```

- `b86b8c983bf03756`

  ```sql
  WITH RECURSIVE scope_roots AS (SELECT DISTINCT ON (s.id) s.id, s.session_id, lr.repo_id, r.repo_url, l.user_id, u.email AS user_email, l.git_branch AS branch, l.first_prompt, l.start_time, EXISTS (SELECT ? FROM logs cl WHERE cl.session_id = s.id AND cl.log_type = ?) AS has_claude … utility_unpriced_models FROM period_roots pr LEFT JOIN period_tree_costs tc ON tc.session_row_id = pr.id ORDER BY pr.anchor, pr.id
  ```

- `b9d2101103268f29`

  ```sql
  UPDATE secret_scan_state st SET pending = true, lease_until = NULL, lines_scanned = ? FROM logs l WHERE l.id = st.log_id AND st.log_id = ANY(?::int[]) AND NOT st.pending AND l.body_rev IS DISTINCT FROM st.scanned_body_rev
  ```

- `b9d45d417420e78a`

  ```sql
  SELECT block_no AS "blockNo", first_line AS "firstLine", line_count AS "lineCount", body::text AS text FROM log_body_blocks WHERE log_id = ? AND block_no = ?
  ```

- `ba006ec5553f0a12`

  ```sql
  WITH RECURSIVE ancestors AS (SELECT id, session_id, parent_session_id, ? AS depth FROM sessions WHERE id = ? UNION ALL SELECT p.id, p.session_id, p.parent_session_id, a.depth + ? FROM sessions p JOIN ancestors a ON a.parent_session_id = p.session_id WHERE a.depth < ?) SELECT l.gi … session_id = a.id AND l.log_type = ? WHERE l.git_repo_root IS NOT NULL OR l.git_worktree_root IS NOT NULL ORDER BY a.depth LIMIT ?
  ```

- `bad07a9c99658fe5`

  ```sql
  select "team_repo_config"."team_repository_id", "team_repo_config"."config", "team_repo_config"."updated_at" from "team_repo_config" inner join "team_repositories" on "team_repositories"."id" = "team_repo_config"."team_repository_id" where ("team_repositories"."team_id" = ? and "team_repositories"."repo_url" = ?)
  ```

- `bad43d7c1585df2d`

  ```sql
  SELECT l.user_id, l.log_type, s.session_id AS sid, s.deleted FROM logs l JOIN sessions s ON s.id = l.session_id WHERE l.id = ?
  ```

- `bce7dd11fa95d6ae`

  ```sql
  SELECT id, body FROM logs_otel WHERE id = ANY(?::int[]) ORDER BY id
  ```

- `bd5c6d26bdbef0d1`

  ```sql
  SELECT call_key, request_id, query_source, model, claude_code_version, prompt_id, agent_id, event_time, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd_micros, cache_write_5m_tokens, cache_write_1h_tokens, effort, speed, skill_name, plugin_name, agent … ource_mask, first_seq FROM otel_calls WHERE session_id = ? AND call_key IN (SELECT jsonb_array_elements_text(?::jsonb)) FOR UPDATE
  ```

- `bee5b8972001f28c`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … el_seq = CASE WHEN otel_reclass_queue.otel_seq IS NULL THEN NULL ELSE GREATEST(otel_reclass_queue.otel_seq, EXCLUDED.otel_seq) END
  ```

- `c3d5c07e73c1d9c5`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.user_id WHE … ens, (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `c46d82d6a0a5914c`

  ```sql
  select "team_repositories"."team_id", "team_repo_config"."config" from "team_repositories" left join "team_repo_config" on "team_repo_config"."team_repository_id" = "team_repositories"."id" where "team_repositories"."repo_url" in (?…) order by "team_repositories"."id" asc
  ```

- `c47c6b2df496258c`

  ```sql
  SELECT id FROM sessions WHERE tool_usage_version IS NULL AND NOT deleted ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED
  ```

- `c802f6f59e17a4c5`

  ```sql
  DELETE FROM otel_reclass_queue WHERE session_id = (SELECT session_id FROM otel_reclass_queue ORDER BY queued_at LIMIT ? FOR UPDATE SKIP LOCKED) RETURNING session_id, queued_at::text AS queued_at, otel_seq
  ```

- `c8c14c05eb894f6f`

  ```sql
  UPDATE secret_scan_state SET pending = ?, config_key = ?, scanned_body_rev = ?::bigint, rule_set_version = ?, fp_key_id = ?, lines_scanned = ?, open_tool_uses = ?::jsonb, has_git_status = ?, lease_until = NULL, attempts = ?, last_error = NULL, scanned_at = now() WHERE log_id = ? RETURNING lease_until::text AS lease
  ```

- `c8ff1e970d18022c`

  ```sql
  select "id", "repo_url", "user_id", "max_upload_bytes", "hook_version", "hook_last_activity", "hook_log_tail", "hook_non_uploadable_logs", "hook_recommendations", "harness_inventory_reported_at", "harness_mcp_per_tool_supported", "tool_wrap_status" from "repositories" where "repositories"."id" = ?
  ```

- `c9b58cf7737666b3`

  ```sql
  UPDATE secret_scan_state SET pending = true, lease_until = NULL WHERE log_id = ANY(?::int[]) AND NOT pending AND (rule_set_version IS DISTINCT FROM ? OR fp_key_id IS DISTINCT FROM ?)
  ```

- `ccc8a9708f199dec`

  ```sql
  select "repo_config"."user_id", "repo_config"."config" from "repo_config" inner join "repositories" on "repo_config"."repo_id" = "repositories"."id" where "repositories"."repo_url" in (?…) order by "repo_config"."repo_id" asc
  ```

- `d1580cc7a78be154`

  ```sql
  SELECT s.id AS session_row_id, l.start_time AS start_time, u.email AS user_email, l.git_branch AS branch, ss.model AS model, ss.lines_changed AS lines_changed, ss.work_time_ms AS work_time_ms, ss.input_tokens AS input_tokens, ss.output_tokens AS output_tokens, ss.cache_read_token …  WHERE cl.session_id = l.session_id AND cl.log_type = ?) AND l.start_time >= ? AND l.start_time <= ? AND l.user_id = ANY(?::int[])
  ```

- `d2624571edda59c3`

  ```sql
  insert into "session_stats" ("session_id", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cache_write_5m_tokens", "cache_write_1h_tokens", "web_search_requests", "input_tokens_fast", "output_tokens_fast", "work_time_ms", "files_edited_writte … o update set "cs_changed_files" = ?, "cs_folders_touched" = ?, "cs_outside_repo_files" = ?, "cs_computed_at" = ?, "updated_at" = ?
  ```

- `d2a18d4766450e09`

  ```sql
  insert into "session_cause_stats" ("session_id", "team_id", "user_id", "threshold", "compaction_tokens", "file_reread_tokens", "unattributed_tokens", "compaction_turns", "file_reread_turns", "unattributed_turns") VALUES (…) on conflict ("session_id", "user_id") where "session_cau …  ?, "file_reread_tokens" = ?, "unattributed_tokens" = ?, "compaction_turns" = ?, "file_reread_turns" = ?, "unattributed_turns" = ?
  ```

- `dbf8812d9cf4aeea`

  ```sql
  select "teams"."access_mode", "teams"."owner_id", "team_members"."user_id", "team_members"."is_manager", "team_members"."is_adlc_trainer" from "teams" left join "team_members" on ("team_members"."team_id" = "teams"."id" and "team_members"."user_id" = ?) where "teams"."id" = ?
  ```

- `dcd961273faf9ba8`

  ```sql
  WITH RECURSIVE ancestors AS (SELECT id, session_id, parent_session_id, ? AS depth FROM sessions WHERE id = ? UNION ALL SELECT p.id, p.session_id, p.parent_session_id, a.depth + ? FROM sessions p JOIN ancestors a ON a.parent_session_id = p.session_id WHERE a.depth < ?) SELECT l.edit_records_sha256 AS sha FROM ancestors a JOIN logs l ON l.session_id = a.id AND l.log_type = ? ORDER BY a.depth LIMIT ?
  ```

- `de75b702755c5f50`

  ```sql
  SELECT (rt_last_at IS NOT NULL) AS has_realtime FROM otel_session_state WHERE session_id = ?
  ```

- `dfdc796207f2135d`

  ```sql
  insert into "session_effort_costs" ("session_id", "model_id", "effort", "calls", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cost", "computed_at") VALUES (…)
  ```

- `e0834081aa0c5003`

  ```sql
  update "sessions" set "okf_extract_version" = ?, "okf_events_truncated" = ? where "sessions"."id" = ?
  ```

- `e3714620798a70af`

  ```sql
  UPDATE secret_scan_state st SET lease_until = now() + make_interval(secs => ?) WHERE st.log_id IN (SELECT c.log_id FROM secret_scan_state c WHERE c.pending AND (c.lease_until IS NULL OR c.lease_until < now()) ORDER BY c.lease_until NULLS FIRST, (c.config_key IS NULL), c.log_id DE … , st.session_id, st.lease_until::text AS lease, st.config_key, st.lines_scanned, st.open_tool_uses, st.has_git_status, st.attempts
  ```

- `e3861e9a26852000`

  ```sql
  SELECT (SELECT s.is_public FROM repo_visibility_settings s WHERE s.user_id = ? AND s.repo_url = ?) AS manual, p.visibility, p.reason, p.checked_at FROM (SELECT ?) one LEFT JOIN repo_visibility_probes p ON p.repo_url = ?
  ```

- `e3d83ad2407347dc`

  ```sql
  select distinct "team_repo_tool_monitor_config"."team_repository_id", "team_repo_tool_monitor_config"."config" from "team_repo_tool_monitor_config" inner join "team_repositories" on "team_repositories"."id" = "team_repo_tool_monitor_config"."team_repository_id" inner join "teams" … nd ("teams"."owner_id" = ? or "team_members"."user_id" is not null)) order by "team_repo_tool_monitor_config"."team_repository_id"
  ```

- `e545204223edc08d`

  ```sql
  SELECT body_block_count AS "blockCount", CASE WHEN body_block_count IS NULL THEN jsonb_typeof(body) END AS "oldType" FROM logs WHERE id = ?
  ```

- `e9199fd1cbad42ae`

  ```sql
  WITH session_upsert AS (INSERT INTO otel_session_totals (session_id, calls, cost_usd_micros, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, first_call_at, last_call_at, seq) VALUES (…) ON CONFLICT (session_id) DO UPDATE SET calls = otel_session_totals.calls + … ast_call_at = GREATEST(otel_agent_totals.last_call_at, EXCLUDED.last_call_at), seq = GREATEST(otel_agent_totals.seq, EXCLUDED.seq)
  ```

- `eb048f717bcaf232`

  ```sql
  insert into "session_stats" ("session_id", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cache_write_5m_tokens", "cache_write_1h_tokens", "web_search_requests", "input_tokens_fast", "output_tokens_fast", "work_time_ms", "files_edited_writte … ?, "shell_lines_removed" = ?, "shell_files_without_lines" = ?, "token_by_service_tier" = ?, "claude_version" = ?, "updated_at" = ?
  ```

- `ef14f5c825b6ce12`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_id = a.par … .session_id = t.top_id JOIN okf_external_snapshots oes ON oes.user_id = b.user_id AND oes.id = b.snapshot_id ORDER BY b.bundle_key
  ```

- `f0ab461b0d3ea896`

  ```sql
  select "value" from "server_secrets" where "server_secrets"."name" = ? limit ?
  ```

- `f1a8b2691399f4df`

  ```sql
  SELECT patterns FROM repo_secret_files WHERE user_id = ? AND repo_url = ?
  ```

- `f226abf5217c14de`

  ```sql
  UPDATE otel_session_state SET transcript_seq = ?, has_provisional = ? WHERE session_id = ?
  ```

- `f2fc64dfaae6b6d8`

  ```sql
  WITH RECURSIVE walk AS (SELECT ?::varchar AS cur, ? AS depth UNION ALL SELECT CASE WHEN s.id IS NOT NULL THEN s.parent_session_id WHEN w.depth = ? THEN ?::varchar ELSE NULL END, w.depth + ? FROM walk w LEFT JOIN sessions s ON s.session_id = w.cur WHERE w.cur IS NOT NULL AND w.dep … ERE s.session_id = w.cur AND s.deleted = true) OR EXISTS (SELECT ? FROM deleted_session_log d WHERE d.session_id = w.cur))) AS hit
  ```

- `f31e11081b1ac9d2`

  ```sql
  WITH RECURSIVE ancestors AS (SELECT id, session_id, parent_session_id, ? AS depth FROM sessions WHERE id = ? UNION ALL SELECT p.id, p.session_id, p.parent_session_id, a.depth + ? FROM sessions p JOIN ancestors a ON a.parent_session_id = p.session_id WHERE a.depth < ?), artisyn_lo … .body) WITH ORDINALITY AS t(evt, no) WHERE evt->>? = ? AND (evt->? IS NOT NULL OR evt->? IS NOT NULL) ORDER BY b.first_line + t.no
  ```

- `f4e60d13da5744cf`

  ```sql
  DELETE FROM session_file_stats WHERE session_id = ? AND user_id = ?
  ```

- `f77fb204be828554`

  ```sql
  WITH RECURSIVE descendant_sessions AS (SELECT id, session_id, parent_session_id, id AS root_id, ? AS depth FROM sessions WHERE id = ANY(?::bigint[]) UNION ALL SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + ? FROM sessions s JOIN descendant_sessions d ON s.pa … (SELECT id FROM sessions WHERE id IN (SELECT unnest(?::bigint[]) UNION SELECT id FROM descendant_sessions) FOR UPDATE SKIP LOCKED)
  ```

- `f8a8040ca55ef7dd`

  ```sql
  INSERT INTO otel_session_state (session_id, user_id) VALUES (…) ON CONFLICT (session_id) DO NOTHING
  ```

- `fb28ba89731145ae`

  ```sql
  SELECT l.id AS "logId", l.session_id AS "sessionRowId", s.session_id AS "sessionId", l.log_type AS "logType", l.user_id AS "userId" FROM logs l JOIN sessions s ON s.id = l.session_id WHERE l.session_id = ANY(?::int[]) AND l.log_type = ANY(?::text[]) AND (l.body IS NULL OR (l.body_block_count IS NULL AND jsonb_typeof(l.body) = ?)) ORDER BY l.id
  ```

- `fcdd1dae1d9e53a7`

  ```sql
  WITH RECURSIVE descendant_sessions AS (SELECT id, session_id, parent_session_id, id AS root_id, ? AS depth FROM sessions WHERE id = ANY(?::bigint[]) UNION ALL SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + ? FROM sessions s JOIN descendant_sessions d ON s.pa … id UNION ALL SELECT NULL, NULL, EXISTS (SELECT ? FROM descendant_sessions d JOIN session_request_ids sri ON sri.session_id = d.id)
  ```

- `fd5d8feb5a027895`

  ```sql
  SELECT id, name, regex, severity FROM repo_secret_patterns WHERE (user_id, repo_url) IN (?…) AND disabled_reason IS NULL ORDER BY id
  ```

- `fdf0e1ef2022d300`

  ```sql
  delete from "session_tool_stats" where "session_tool_stats"."session_id" = ?
  ```

- `fe6213374bc5d782`

  ```sql
  WITH RECURSIVE descendant_sessions AS (SELECT id, session_id, parent_session_id, id AS root_id, ? AS depth FROM sessions WHERE id = ANY(?::bigint[]) UNION ALL SELECT s.id, s.session_id, s.parent_session_id, d.root_id, d.depth + ? FROM sessions s JOIN descendant_sessions d ON s.pa … session_id, d.depth, s.workflow_run_id, s.deleted FROM descendant_sessions d JOIN sessions s ON s.id = d.id ORDER BY d.id, d.depth
  ```

- `ff88ef477a70369d`

  ```sql
  UPDATE otel_session_state SET seq = seq + ? WHERE session_id = ? RETURNING seq
  ```

- `01b7c8c9d8ce37ea`

  ```sql
  SELECT session_pk FROM session_reextract_queue WHERE session_pk = ? FOR UPDATE SKIP LOCKED
  ```

- `027885237e7aee35`

  ```sql
  SELECT s.id AS session_row_id, l.start_time AS start_time, u.email AS user_email, l.git_branch AS branch, ss.model AS model, ss.lines_changed AS lines_changed, ss.work_time_ms AS work_time_ms, ss.input_tokens AS input_tokens, ss.output_tokens AS output_tokens, ss.cache_ … log_type = ?) AND l.start_time >= ? AND l.start_time <= ? AND l.user_id = ANY(?::int[]) AND COALESCE(l.git_branch, ?) IN (?…)
  ```

- `0e94d48a8c9890f8`

  ```sql
  insert into "budget_notices" ("id", "budget_id", "scope_kind", "user_id", "team_id", "repo_url", "budget_label", "period", "amount_micros", "time_zone", "period_start", "period_end", "threshold", "spend_micros", "superseded_by", "created_at") VALUES (…) on conflict do nothing returning "id"
  ```

- `1aebadf435f75c47`

  ```sql
  WITH RECURSIVE scope_roots AS (SELECT DISTINCT ON (s.id) s.id, s.session_id, lr.repo_id, r.repo_url, l.user_id, u.email AS user_email, l.git_branch AS branch, l.first_prompt, l.start_time, EXISTS (SELECT ? FROM logs cl WHERE cl.session_id = s.id AND cl.log_type = ?) AS  … ty_unpriced_models FROM period_roots pr LEFT JOIN period_tree_costs tc ON tc.session_row_id = pr.id ORDER BY pr.anchor, pr.id
  ```

- `1df792a61821eb83`

  ```sql
  SELECT tr.id FROM team_repositories tr WHERE tr.repo_url IN (SELECT r.repo_url FROM logs l JOIN log_repositories lr ON lr.log_id = l.id JOIN repositories r ON r.id = lr.repo_id WHERE l.session_id = ?) ORDER BY tr.id FOR SHARE OF tr
  ```

- `295f2d5eaf550d23`

  ```sql
  delete from "session_changed_paths" where "session_changed_paths"."session_id" = ANY(?::int[])
  ```

- `353314dd4d7d6fff`

  ```sql
  insert into "repo_code_inventory" ("id", "repo_id", "captured_at", "branch", "commit_sha", "tracked_files", "tracked_lines", "tracked_binary_files", "created_at") VALUES (…) on conflict ("repo_id", "captured_at", "branch") do update set "commit_sha" = excluded.commit_sh … s" = excluded.tracked_files, "tracked_lines" = excluded.tracked_lines, "tracked_binary_files" = excluded.tracked_binary_files
  ```

- `36ff8ab6e09d37a8`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_ … n = NULL WHERE tool_usage_version IS NOT NULL AND id IN (SELECT id FROM top_ancestors UNION SELECT top_id FROM top_ancestors)
  ```

- `3d48639da39816cd`

  ```sql
  insert into "session_cause_stats" ("session_id", "team_id", "user_id", "threshold", "compaction_tokens", "file_reread_tokens", "unattributed_tokens", "compaction_turns", "file_reread_turns", "unattributed_turns") VALUES (…) on conflict ("session_id", "team_id") where "s … file_reread_tokens" = ?, "unattributed_tokens" = ?, "compaction_turns" = ?, "file_reread_turns" = ?, "unattributed_turns" = ?
  ```

- `40f5303dcf6dc7d5`

  ```sql
  DELETE FROM session_reextract_queue WHERE session_pk = ?
  ```

- `453f7a4e74170d74`

  ```sql
  WITH RECURSIVE ancestors AS (SELECT id AS start_id, id, parent_session_id, ? AS depth FROM sessions WHERE id = ANY(?::int[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM sessions p JOIN ancestors a ON a.parent_session_id = p.session_id WHERE  … tart_id) a.start_id, a.id FROM ancestors a JOIN logs l ON l.session_id = a.id AND l.log_type = ? ORDER BY a.start_id, a.depth
  ```

- `47350dad64bf0dda`

  ```sql
  SELECT DISTINCT r.id FROM repositories r INNER JOIN team_members tm ON tm.user_id = r.user_id AND tm.team_id = ? WHERE r.repo_url = ?
  ```

- `4869b250b9db243b`

  ```sql
  insert into "budget_events" ("id", "budget_id", "scope_kind", "user_id", "team_id", "repo_url", "budget_label", "actor_user_id", "actor_email", "event_type", "details", "created_at") VALUES (…)
  ```

- `489a7d953cd53d3a`

  ```sql
  SELECT id, name, regex, severity FROM repo_secret_patterns WHERE user_id = ? AND repo_url = ? AND disabled_reason IS NULL ORDER BY id
  ```

- `49f9a35d0356c852`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.u … (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `4a45d511ebb1fdbf`

  ```sql
  insert into "harness_elements" ("id", "repo_id", "kind", "name", "mcp_server", "mcp_connected", "schema_size_tokens", "source", "first_seen", "last_seen", "created_at") VALUES (…) on conflict ("repo_id", "kind", "name") do nothing
  ```

- `4c51ceca65a485cf`

  ```sql
  insert into "sessions" ("id", "session_id", "parent_session_id", "workflow_run_id", "agent_description", "workflow_phase", "deleted", "harness_snapshot_id", "okf_snapshot_id", "tool_usage_version", "okf_extract_version", "okf_events_truncated") VALUES (…) on conflict ("session_id") do update set "parent_session_id" = excluded.parent_session_id, "deleted" = sessions.deleted returning "id"
  ```

- `4d029163303a13b8`

  ```sql
  SELECT s.id AS session_row_id, l.start_time AS start_time, u.email AS user_email, l.git_branch AS branch, ss.model AS model, ss.lines_changed AS lines_changed, ss.work_time_ms AS work_time_ms, ss.input_tokens AS input_tokens, ss.output_tokens AS output_tokens, ss.cache_ … session_id AND cl.log_type = ?) AND l.start_time >= ? AND l.start_time <= ? AND l.user_id = ANY(?::int[]) AND u.email IN (?…)
  ```

- `5c6525bde1aa35bc`

  ```sql
  INSERT INTO session_file_stats (session_id, category_name, file_count, byte_count, team_id) VALUES (…) ON CONFLICT (session_id, category_name, team_id) WHERE team_id IS NOT NULL DO UPDATE SET file_count = excluded.file_count, byte_count = excluded.byte_count
  ```

- `5e47711be7d33fa9`

  ```sql
  DELETE FROM repo_code_inventory WHERE repo_id = ? AND id NOT IN (SELECT id FROM repo_code_inventory WHERE repo_id = ? ORDER BY captured_at DESC, id DESC LIMIT ?)
  ```

- `60748f52bac0d24c`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.u … oots JOIN root_repos rr ON rr.id = fb_roots.session_id LEFT JOIN otel_session_state st ON st.session_id = fb_roots.session_id
  ```

- `72fbab1c8f4643a3`

  ```sql
  INSERT INTO log_blocks (log_id, block_no, first_line, line_count, bytes, checksum, body) VALUES (…) ON CONFLICT (log_id, block_no) DO UPDATE SET first_line = excluded.first_line, line_count = excluded.line_count, bytes = excluded.bytes, checksum = excluded.checksum, body = excluded.body, gz = NULL, gz_crc32 = NULL, gz_text_bytes = NULL
  ```

- `82d29f04a68b9f56`

  ```sql
  WITH RECURSIVE scoped_roots AS (SELECT DISTINCT s.id, l.user_id FROM sessions s INNER JOIN logs l ON l.session_id = s.id AND l.log_type = ? INNER JOIN log_repositories lr ON lr.log_id = l.id WHERE lr.repo_id = ANY(?::int[]) AND s.deleted = false AND l.start_time <= ? AN … (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `87d29678c43988b3`

  ```sql
  UPDATE otel_session_state SET seq = ?, has_spans = ?, has_provisional = ?, otel_hook_version = ?, rt_last_at = CASE WHEN ? THEN now() ELSE rt_last_at END, plan = ?, seat_type = ?, provider = ?, custom_base_url = ?, account_event_at = ?::timestamptz WHERE session_id = ? RETURNING rt_last_at
  ```

- `8a97a10c2b15b545`

  ```sql
  SELECT s.id AS session_row_id, l.start_time AS start_time, u.email AS user_email, l.git_branch AS branch, ss.model AS model, ss.lines_changed AS lines_changed, ss.work_time_ms AS work_time_ms, ss.input_tokens AS input_tokens, ss.output_tokens AS output_tokens, ss.cache_ … ANY(?::int[]) AND EXISTS (SELECT ? FROM session_tags st WHERE st.session_id = s.id AND st.key = ?::text AND st.value IN (?…))
  ```

- `94cf2d083ac0ffbb`

  ```sql
  SELECT tr.id AS link_id, tr.session_policy AS policy, r.id AS rule_id, r.expression FROM team_repositories tr LEFT JOIN team_repository_session_rules r ON r.team_repository_id = tr.id WHERE tr.id = ANY(?::int[]) AND (tr.session_policy = ? OR r.id IS NOT NULL) ORDER BY tr.id, r.position
  ```

- `95555fd0a6f22942`

  ```sql
  SELECT r.id FROM repositories r WHERE r.user_id = ? AND r.repo_url = ?
  ```

- `9a6b3ca09a94f492`

  ```sql
  insert into "harness_elements" ("id", "repo_id", "kind", "name", "mcp_server", "mcp_connected", "schema_size_tokens", "source", "first_seen", "last_seen", "created_at") VALUES (…) on conflict ("repo_id", "kind", "name") do update set "mcp_server" = excluded.mcp_server,  … ed.schema_size_tokens, "source" = excluded.source, "last_seen" = GREATEST(excluded.last_seen, "harness_elements"."last_seen")
  ```

- `a4dd406b4027a2a3`

  ```sql
  WITH RECURSIVE ancestor_walk AS (SELECT s.id AS start_id, s.id AS cur_id, s.parent_session_id, ? AS depth FROM sessions s WHERE s.id = ANY(?::bigint[]) UNION ALL SELECT a.start_id, p.id, p.parent_session_id, a.depth + ? FROM ancestor_walk a JOIN sessions p ON p.session_ … id AS id, cur_id AS top_id FROM ancestor_walk ORDER BY start_id, depth DESC, cur_id) SELECT top_id FROM top_ancestors LIMIT ?
  ```

- `a59a5a0f33e1ef86`

  ```sql
  insert into "session_stats" ("session_id", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cache_write_5m_tokens", "cache_write_1h_tokens", "web_search_requests", "input_tokens_fast", "output_tokens_fast", "work_time_ms", "files_edi … assistant" = ?, "list_flags_version" = ?, "claude_line_count" = ?, "updated_at" = ?, "workflows" = ?, "workflows_version" = ?
  ```

- `a9a3b9ae49168b2b`

  ```sql
  WITH RECURSIVE scoped_roots AS (SELECT DISTINCT s.id, l.user_id FROM sessions s INNER JOIN logs l ON l.session_id = s.id AND l.log_type = ? INNER JOIN log_repositories lr ON lr.log_id = l.id WHERE lr.repo_id = ANY(?::int[]) AND s.deleted = false AND l.start_time <= ? AN … (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `ab115232daedc9a7`

  ```sql
  SELECT (SELECT t.seq FROM otel_session_totals t WHERE t.session_id = ?) AS totals_seq, (SELECT b.seq FROM otel_cost_buckets b WHERE b.session_id = ? ORDER BY b.seq DESC LIMIT ?) AS bucket_seq
  ```

- `aceaa0c9bbde4c4e`

  ```sql
  insert into "session_okf_external_bundles" ("session_id", "bundle_key", "user_id", "snapshot_id", "bound_at") VALUES (…)
  ```

- `ae1dfdf1b4bccd42`

  ```sql
  insert into "upload_queue_measurements" ("id", "session_id", "log_type", "started_at", "finished_at", "duration_ms", "queue_latency_ms", "size_bytes", "outcome") VALUES (…)
  ```

- `b0c1f153530a45a4`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.u … oots JOIN root_repos rr ON rr.id = fb_roots.session_id LEFT JOIN otel_session_state st ON st.session_id = fb_roots.session_id
  ```

- `b3618af3527ccc38`

  ```sql
  WITH RECURSIVE team_repo_ids AS (SELECT r.id AS repo_id, MIN(r.id) OVER (PARTITION BY tr.repo_url) AS team_repo_id, tr.repo_url FROM team_repositories tr JOIN team_members tm ON tm.team_id = tr.team_id JOIN repositories r ON r.repo_url = tr.repo_url AND r.user_id = tm.u … (SELECT ROUND(percentile_cont(?) WITHIN GROUP (ORDER BY ps.cost))::bigint FROM per_session ps) AS median_session_cost FROM fb
  ```

- `ba36944a3000248f`

  ```sql
  insert into "session_stats" ("session_id", "model", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "cache_write_5m_tokens", "cache_write_1h_tokens", "web_search_requests", "input_tokens_fast", "output_tokens_fast", "work_time_ms", "files_edi … _repo_files" = excluded.cs_outside_repo_files, "cs_computed_at" = excluded.cs_computed_at, "updated_at" = excluded.updated_at
  ```

- `bad4e81f2119e850`

  ```sql
  update "repositories" set "tool_wrap_status" = ? where "repositories"."id" = ?
  ```

- `bb6fec7b3ff50943`

  ```sql
  SELECT tool_wrap_status FROM repositories WHERE id = ? FOR UPDATE
  ```

- `c6980f5e24c56c52`

  ```sql
  UPDATE secret_scan_state SET pending = ?, config_key = ?, scanned_body_rev = ?::bigint, rule_set_version = ?, fp_key_id = ?, lines_scanned = ?, open_tool_uses = ?::jsonb, has_git_status = has_git_status OR ?, lease_until = now() + make_interval(secs => ?), attempts = ?, last_error = NULL, scanned_at = now() WHERE log_id = ? RETURNING lease_until::text AS lease
  ```

- `cabd63da0cb40932`

  ```sql
  select "repo_config"."config" from "repo_config" inner join "repositories" on "repositories"."id" = "repo_config"."repo_id" where ("repositories"."repo_url" = ? and "repo_config"."user_id" = ?) order by "repo_config"."repo_id" asc limit ?
  ```

- `d44db059a52eadef`

  ```sql
  insert into "secret_findings" ("id", "log_id", "session_id", "user_id", "occurrence_key", "rule_id", "category", "severity", "source", "tool_name", "mcp_server", "tool_use_id", "message_id", "sub_agent_id", "line", "occurred_at", "location", "file_path", "mask", "fingerprint", "context", "team_pattern_id", "created_at") VALUES (…) on conflict do nothing
  ```

- `df7775fd2f9a30e3`

  ```sql
  insert into "sessions" ("id", "session_id", "parent_session_id", "workflow_run_id", "agent_description", "workflow_phase", "deleted", "harness_snapshot_id", "okf_snapshot_id", "tool_usage_version", "okf_extract_version", "okf_events_truncated") VALUES (…) on conflict (" … n_id" = excluded.parent_session_id, "workflow_run_id" = excluded.workflow_run_id, "deleted" = sessions.deleted returning "id"
  ```

- `e4f8a280f9b0aab6`

  ```sql
  DELETE FROM team_repository_session_matches WHERE session_id = ?
  ```

- `e5ac45b3ac228385`

  ```sql
  select CASE WHEN jsonb_typeof("repo_config"."config" -> ?) = ? THEN ("repo_config"."config" ->> ?)::int ELSE NULL END from "repo_config" inner join "repositories" on "repo_config"."repo_id" = "repositories"."id" where ("repositories"."repo_url" in (?…) and "repo_config"."user_id" = ?) order by "repo_config"."repo_id" asc limit ?
  ```

- `e6e972edf285c9e1`

  ```sql
  insert into "okf_external_snapshots" ("user_id", "id", "bundle_key", "taken_at", "file_count", "omitted", "body", "created_at") VALUES (…) on conflict ("user_id", "id") do nothing
  ```
