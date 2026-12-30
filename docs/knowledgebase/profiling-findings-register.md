---
type: "Reference"
title: "Profiling Findings Register"
description: "What the profiling mode found in Log Hub and what was decided for each finding: to be fixed, fixed, kept on purpose, or a false finding, each with its reason. The perf-findings skill reads these tables before it reports."
tags: [performance, profiling, observability]
generated: { by: "claude-code", at: "2026-12-30T04:30:00+04:00" }
---

# Profiling Findings Register

The rules of the [profiling mode](profiling-mode.md) have no thresholds, so a finding is a question, not
yet a defect. This register keeps the answers. Look here before investigating a finding, and before
removing a repetition: many of them protect something.

The `perf-findings` skill reads the tables below and shows as new only what has no decision here.

## Decisions

| Decision | Meaning |
|---|---|
| `open` | Real, not fixed yet. The reason names the task or requirement |
| `fixed` | Fixed. If it is seen again on a version with the fix, it is a regression |
| `kept` | Real, but stays on purpose; removing it would break what the reason names |
| `false` | Not a repetition: different periods, scopes or locks that only share an SQL shape |

A `fixed` detail is still reported by an installation older than the fix (GH-298). A repeat that was fixed
inside one item but remains between the items of a tick (trees, scopes, repositories) is `kept` or `false`,
and its reason says what is loaded once.

## What was found

- **Fixed:** access scopes read per team, idle OTEL roots examined on every tick, transcripts walked
  several times, lists requested again during a page load, and rows that the access check had already loaded.
- **Kept on purpose:** jobs that take one item per transaction, checks repeated under a lock, bodies read
  block by block, and the second read of a staged upload.
- **False:** reports that compute the current and the previous period, and two different locks with one SQL
  shape.

## How to maintain it

- One heading `### <kind> <name>` per unit, exactly as in the finding. One table row per decision, with one
  or more details in backticks. A detail appears once per unit. The skill's script reads this format and
  stops with an error when it is broken.
- For `n-plus-one` the detail is the hash of the SQL shape. When a query changes its text, its hash
  changes: add the new hash and remove the old one once no supported version sends it.
- When a finding is fixed, change `open` to `fixed` and say what was done.
- Write no installation names, dates or counts here. Describe the operation.
- The SQL shapes, and the check behind each `fixed`, are in `findings.md` of the task
  `2026-12-29-profiling-findings-fix`.

## Page load

### tab page-load

| Decision | Detail | Reason |
|---|---|---|
| fixed | `GET /api/v1/repositories` `GET /api/v1/teams` `GET /api/v1/teams/:teamId/repositories` | Components that mount after the navigation give the shared lists a `staleTime` of 5 s, the Teams page 1 s. A page that is opened by a click more than that after the first answer asks again on purpose |

## API calls

### api GET /api/v1/otel/live/status

| Decision | Detail | Reason |
|---|---|---|
| fixed | `1116d57894a5333f` `65b93ca0b2bff753` `dbf8812d9cf4aeea` | `resolveTeamScopes` loads role, acknowledged members and links with session rules of all teams in one query |

### api GET /api/v1/otel/live

| Decision | Detail | Reason |
|---|---|---|
| fixed | `1116d57894a5333f` `65b93ca0b2bff753` `dbf8812d9cf4aeea` | `resolveTeamScopes` loads role, acknowledged members and links with session rules of all teams in one query |

### api GET /api/v1/repositories/:repoId/otel/facts

| Decision | Detail | Reason |
|---|---|---|
| false | `0ce190813af9558d` `366ad22fbd155820` `80ec05dc3684c2a2` `82d29f04a68b9f56` `a9a3b9ae49168b2b` | The same aggregate for the current and the previous period, with different filters |

### api GET /api/v1/teams/:teamId/otel/facts

| Decision | Detail | Reason |
|---|---|---|
| false | `1d68cb470f35e000` `784015276cb96e18` `96bd46a2a7404e80` `c3d5c07e73c1d9c5` `49f9a35d0356c852` `60748f52bac0d24c` `b0c1f153530a45a4` `b3618af3527ccc38` | The same aggregate for the current and the previous period, with different filters |

### api GET /api/v1/repositories/:repoId/reports/executive-summary

| Decision | Detail | Reason |
|---|---|---|
| false | `154aa149e773310a` `70f0bbe6eb405c80` `ad28286616327ea5` `d1580cc7a78be154` `8a97a10c2b15b545` `4d029163303a13b8` `027885237e7aee35` | The report is computed for the current and the previous period |

### api GET /api/v1/repositories/:repoId/secrets/key-files

| Decision | Detail | Reason |
|---|---|---|
| fixed | `e3861e9a26852000` | `loadRepoExposures` loads the visibility of all matched folders in one query |

### api GET /api/v1/repositories/:repoId/sessions/export-scope

| Decision | Detail | Reason |
|---|---|---|
| fixed | `c8ff1e970d18022c` | The repository row of the access check is passed on |

### api GET /api/v1/repositories/:repoId/settings

| Decision | Detail | Reason |
|---|---|---|
| fixed | `c8ff1e970d18022c` | The repository row of the access check is passed on |
| fixed | `bad07a9c99658fe5` `8dac91e4b0054227` `cabd63da0cb40932` | `getRepoSettings` loads the personal and the team configuration once for the effective values, the attribution and the team values |

### api GET /api/v1/repositories/:repoId/spend

| Decision | Detail | Reason |
|---|---|---|
| fixed | `1116d57894a5333f` | The ids of the links with session rules are passed on; the visible users are not |
| false | `96fd8f9ac76bd4cd` `b86b8c983bf03756` `1aebadf435f75c47` | Spend of the period shown and of the previous one |

### api GET /api/v1/repositories/:repoId/tool-monitoring/config

| Decision | Detail | Reason |
|---|---|---|
| fixed | `c8ff1e970d18022c` | The repository row of the access check is passed on |

### api GET /api/v1/repositories/:repoId/tool-monitoring/summary

| Decision | Detail | Reason |
|---|---|---|
| fixed | `c8ff1e970d18022c` | The repository row of the access check is passed on |

### api GET /api/v1/teams/:teamId/members

| Decision | Detail | Reason |
|---|---|---|
| fixed | `93e1989b2bc6b3e4` | The team row of the access guard is passed on |

### api GET /api/v2/post-turn-analysis/config

| Decision | Detail | Reason |
|---|---|---|
| kept | `8dac91e4b0054227` `bad07a9c99658fe5` | Two features resolve the same team and configuration on their own: one shared load would let a failure of one switch both off |

### api POST /api/v1/auth/login

| Decision | Detail | Reason |
|---|---|---|
| kept | `7b02796435c709f2` | The login library regenerates the session against session fixation and saves it; the session library saves it again when the response ends |

### api POST /api/v2/otel-realtime

| Decision | Detail | Reason |
|---|---|---|
| fixed | `2c1bbabbdf2e4cd2` | `applyOtelLines` takes the locked state row instead of reading it again |
| false | `615f33676d88352c` | Two different advisory locks: the owner of the session and the session rules of its root |

## Uploads

### upload artisyn

| Decision | Detail | Reason |
|---|---|---|
| kept | `staged-upload` | The first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file |
| kept | `transcript` | The uploaded log is read in one shared pass. What is left are the transcripts of the tree when their file statistics are rebuilt: a pass for file statistics and OKF calls, which needs the result of the OKF result pass before it |
| fixed | `460e0d171df07e53` `ef14f5c825b6ce12` | OKF options are loaded once per tree |
| fixed | `0cb613c6dbb2e758` | The repositories linked to the log are read once, after the links are written |
| fixed | `a4dd406b4027a2a3` | The root of the tree is resolved once for the OKF snapshot and the external ones (`lazyRootSessionDbId`) |
| fixed | `b17fde134d1b898f` `70332f41528c15e3` `d2624571edda59c3` | Changed paths and change counters are written for the whole tree in batches |
| fixed | `4e577a070bdc69ac` `ba006ec5553f0a12` | Descendants and repository roots of the tree are looked up once and passed on |
| false | `94d96dcc49fc81cc` `f4e60d13da5744cf` `47f4d85c9a043a81` `5c6525bde1aa35bc` | File statistics are deleted and written per scope: the user and each team have their own category list |
| kept | `2b1589b8a9219b5c` `784ff4c1b15d0ceb` `e0834081aa0c5003` | OKF access is written per session: one transcript in memory at a time |
| kept | `b9d45d417420e78a` `e545204223edc08d` | A stored body is read block by block, to keep memory bounded |
| kept | `615f33676d88352c` | Locks of separate transactions |
| kept | `f2fc64dfaae6b6d8` | Deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction |
| false | `353314dd4d7d6fff` `5e47711be7d33fa9` `4a45d511ebb1fdbf` `9a6b3ca09a94f492` | Code inventory and harness elements of each repository linked to the log |
| false | `aceaa0c9bbde4c4e` `e6e972edf285c9e1` | One row per external knowledge base of the upload; which one is bound depends on those before it |

### upload claude

| Decision | Detail | Reason |
|---|---|---|
| kept | `staged-upload` | The first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file |
| kept | `transcript` | The independent extractors share one pass. The two OKF passes stay: the call pass needs the result of the OKF result pass, and so does the pass for the results of Workflow calls |
| fixed | `c46d82d6a0a5914c` | The team configuration is shared between file and cause statistics when their repository URLs are equal |
| kept | `51a5acb9a7659ba9` `615f33676d88352c` `a09b0f76e71b25a4` `acb0240f3e148836` | Tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing |
| kept | `dcd961273faf9ba8` | The edit hash must be read under the same lock as the statistics it describes |
| kept | `f2fc64dfaae6b6d8` | Deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction |
| false | `94d96dcc49fc81cc` `f4e60d13da5744cf` `47f4d85c9a043a81` `5c6525bde1aa35bc` | File statistics are deleted and written per scope: the user and each team have their own category list |
| false | `3d48639da39816cd` | Cause statistics are written per scope: the user and each team have their own threshold |
| kept | `b9d45d417420e78a` | A stored body is read block by block, to keep memory bounded |
| kept | `72fbab1c8f4643a3` | A body is written block by block, to keep memory bounded |
| false | `ae1dfdf1b4bccd42` | One row for this upload, one insert for the older uploads it replaced |

### upload claude-subagent

| Decision | Detail | Reason |
|---|---|---|
| kept | `staged-upload` | The first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file |
| kept | `transcript` | The independent extractors share one pass. The two OKF passes stay: the call pass needs the result of the OKF result pass, and so does the pass for the results of Workflow calls |
| kept | `51a5acb9a7659ba9` `615f33676d88352c` `057fb54962a44e4f` `7c74c9759817303c` `4c51ceca65a485cf` `df7775fd2f9a30e3` `a09b0f76e71b25a4` `acb0240f3e148836` | Tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing |
| kept | `dcd961273faf9ba8` | The edit hash must be read under the same lock as the statistics it describes |
| kept | `f2fc64dfaae6b6d8` | Deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction |
| false | `94d96dcc49fc81cc` `f4e60d13da5744cf` `47f4d85c9a043a81` `5c6525bde1aa35bc` | File statistics are deleted and written per scope: the user and each team have their own category list |

### upload claude-otel

| Decision | Detail | Reason |
|---|---|---|
| kept | `staged-upload` | The first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file |
| kept | `transcript` | One pass gives the key and the summary before the transaction opens; the second writes the lines to `logs_otel` inside it. Keeping the lines from the first pass would hold the chunk in memory |
| kept | `f2fc64dfaae6b6d8` | Deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction |

### upload tool-calls

| Decision | Detail | Reason |
|---|---|---|
| kept | `staged-upload` | The first read only hashes, so a torn, unchanged or deleted-session upload is dropped before anything is parsed or written to a temporary file |
| kept | `51a5acb9a7659ba9` `615f33676d88352c` `a09b0f76e71b25a4` `acb0240f3e148836` | Tree locks, `sessions` upsert and owner lookup: the check for an unchanged body and the write are two transactions, so that no lock is held during parsing |
| kept | `f2fc64dfaae6b6d8` | Deleted-session check: once without a lock to avoid parsing, then under the tree lock in each transaction |

## Background jobs

### job otel-projection-tick

| Decision | Detail | Reason |
|---|---|---|
| fixed | `idle-otel-roots` | The step runs on the first and every 12th tick. No root is marked as examined, or some would stay provisional for good |
| fixed | `de75b702755c5f50` | `has_realtime` comes from the locked state row |
| kept | `2c1bbabbdf2e4cd2` | The state row is read once per root, under its lock; the repeats are other roots |
| kept | `03c81524a478733b` `ab115232daedc9a7` | Freshness of totals and buckets: checked for each chunk until one found them fresh or rebuilt them, because an older server may have written the rows. `ab115232daedc9a7` replaced `03c81524a478733b` when the query text changed |
| kept | `c802f6f59e17a4c5` | One reclassification per transaction, and a last query that finds the queue empty |
| kept | `bce7dd11fa95d6ae` `f8a8040ca55ef7dd` `2642f77864555f3e` `471dc08f23621cac` `4d1466a2c85964e9` `6d74c28d1c2182da` | A failing root must not lose the data of others |
| kept | `bd5c6d26bdbef0d1` `3ed4a31507216ed3` `08114c3a77888d90` `b0926755fa3808a1` `16e6bafdf679e50e` `8e3ea1913a4bea08` `e9199fd1cbad42ae` `6801e03d231dd03a` `87d29678c43988b3` | One apply per chunk: `seq` and the kinds of change depend on it. `87d29678c43988b3` replaced `6801e03d231dd03a` when the query text changed |
| kept | `fcdd1dae1d9e53a7` `b49569b6fdd6b815` `b7dc25ebd9a6d988` `ff88ef477a70369d` `2313c39a3ab1602c` `6d7c0bd237ec0422` `7a4393af007db10c` `af82cd079cacda93` `74709846aebd98b6` `f226abf5217c14de` | Reclassification and recalculated totals of one root at a time |
| kept | `1df792a61821eb83` `615f33676d88352c` `94cf2d083ac0ffbb` `e4f8a280f9b0aab6` | Session rules are evaluated per root, inside its transaction and under its own lock |

### job session-reextract-tick

| Decision | Detail | Reason |
|---|---|---|
| kept | `transcript` | The independent extractors share one pass. The two OKF passes stay: the call pass needs the result of the OKF result pass, and so does the pass for the results of Workflow calls |
| kept | `f31e11081b1ac9d2` `dcd961273faf9ba8` `ba006ec5553f0a12` `89bd028072417187` `460e0d171df07e53` `ef14f5c825b6ce12` `453f7a4e74170d74` `4e577a070bdc69ac` | Edit records, edit hash, repository roots, tree URLs, OKF snapshots and descendants are loaded once per tree (`loadTreeDerivedInputs`); the repeats are other trees |
| kept | `0794d0651d5a54eb` `4d7dc4bfb31d3b7f` `06965cc464eb4330` `60a399657fcb25e2` `dfdc796207f2135d` | Models are registered and costs recomputed once per tree; the repeats are other trees |
| kept | `75b5c5a35af8a8eb` `c46d82d6a0a5914c` `ccc8a9708f199dec` `e5ac45b3ac228385` | Cause statistics use only the links of the session itself, and the scopes and thresholds depend on the user of each log; one value per tree would change stored data |
| kept | `591928ee450fa4d2` `01b7c8c9d8ce37ea` `40f5303dcf6dc7d5` `51a5acb9a7659ba9` `fb28ba89731145ae` `36ff8ab6e09d37a8` | One tree per transaction (lock, claim, its logs, end of the claim), and a last query that finds the queue empty |
| kept | `b9d45d417420e78a` `e545204223edc08d` | A stored body is read block by block, to keep memory bounded |
| kept | `0ac347e961afc202` `28f9e9a5d6092bab` `2b1589b8a9219b5c` `35976c3a65c16dff` `68d82bba466a8ffe` `70332f41528c15e3` `784ff4c1b15d0ceb` `8b37c3c149247e59` `931fd8c6dad6008a` `b17fde134d1b898f` `295f2d5eaf550d23` `b5599c37b7ebbd17` `bee5b8972001f28c` `d2624571edda59c3` `ba36944a3000248f` `a59a5a0f33e1ef86` `e0834081aa0c5003` `eb048f717bcaf232` `fdf0e1ef2022d300` | Derived rows are written per transcript: one transcript in memory at a time. `295f2d5eaf550d23` replaced `b17fde134d1b898f` when the query text changed; `ba36944a3000248f` replaced `d2624571edda59c3` when the query text changed |
| false | `94d96dcc49fc81cc` `f4e60d13da5744cf` `47f4d85c9a043a81` `5c6525bde1aa35bc` | File statistics are deleted and written per scope: the user and each team have their own category list |
| false | `d2a18d4766450e09` `3d48639da39816cd` | Cause statistics are written per scope: the user and each team have their own threshold |

### job tool-usage-rebuild-tick

| Decision | Detail | Reason |
|---|---|---|
| kept | `transcript` | One walk feeds shell and MCP calls; the pass for the results needs these calls |
| false | `10cdccee1849e25a` `e3d83ad2407347dc` | The monitored tools are resolved once per user and repository URL of a batch; the repeats are other users or repositories |
| kept | `c47c6b2df496258c` `f77fb204be828554` `7765d18bf3337970` | Claim of a batch, and a last query that finds nothing left |
| kept | `fe6213374bc5d782` `9e2d613b06b4d754` `fb28ba89731145ae` | Sessions, repositories and logs are read inside the transaction of their tree; reading them earlier could restore rows of a session deleted meanwhile |
| kept | `615f33676d88352c` `b52ea0f837646e08` `7a68e39c6e7a892f` `bad4e81f2119e850` `bb6fec7b3ff50943` | Lock, rewrite and wrapper status per tree: a failing tree must not stop the others |
| kept | `b9d45d417420e78a` `e545204223edc08d` | A stored body is read block by block, to keep memory bounded |

### job secret-scan-tick

| Decision | Detail | Reason |
|---|---|---|
| false | `9f9d2e0947e4741d` `fd5d8feb5a027895` `489a7d953cd53d3a` | Repository and team patterns are loaded once per owner and URLs of a claimed batch; the repeats are other owners or repositories. `489a7d953cd53d3a` replaced `fd5d8feb5a027895` when the query text changed |
| kept | `0570ff812b701e4e` `54af960b247f8793` `f1a8b2691399f4df` | The repositories of the tree and the secret-file list are read per transcript: a new harness snapshot changes the list without releasing the claimed rows, so sharing would miss files |
| kept | `f0ab461b0d3ea896` | The fingerprint key is read per pass: a key that outlives a pass could be older than the one other servers use |
| kept | `42659d9f8bd041b8` `6b1a3a2468bbd2dd` `c8c14c05eb894f6f` `19176d1dae89d092` `c6980f5e24c56c52` `d44db059a52eadef` | Lease check, findings and state per block: they drop results that became stale, and a long transcript continues where it stopped |
| kept | `b9d45d417420e78a` `e545204223edc08d` `6d4d97d41f020799` `88d06dc0da4b3ca0` | A stored body is read block by block, to keep memory bounded |
| kept | `e3714620798a70af` `bad43d7c1585df2d` `00c1bf63a37443a9` | Claim, log row and old findings of each transcript |
| kept | `62a2bb2c79a79f2c` `39eb564731b8c365` `b9d2101103268f29` `c9b58cf7737666b3` | The backfill works page by page |

### job budget-threshold-tick

| Decision | Detail | Reason |
|---|---|---|
| false | `1116d57894a5333f` `665f3bda903ade3f` `b6efd4afc1b4a451` `47350dad64bf0dda` `95555fd0a6f22942` | The rows of a scope are resolved once per tick for all its budgets; the repeats are other scopes |
| kept | `741555bfc6167668` `96fd8f9ac76bd4cd` `b86b8c983bf03756` `1aebadf435f75c47` `0e94d48a8c9890f8` `4869b250b9db243b` | Period, spend, notices and events per budget: a failing budget must not stop the notices of others |

### job upload-queue-tick

| Decision | Detail | Reason |
|---|---|---|
| kept | `37ec5f0701e0ff05` `7a96f7104cd1ff0f` `9afa4300d2a7060f` | One upload per claim: leases, the order of appends and the choice of the newest full upload depend on it |

### job log-body-gz-tick

| Decision | Detail | Reason |
|---|---|---|
| kept | `5a4467cef862cfd4` `855b26b414640ad4` `adc5332de1c18333` | One block per transaction keeps memory and locks small; the last claim finds nothing left |

### job session-retention-tick

| Decision | Detail | Reason |
|---|---|---|
| kept | `53789b7a0f77acf7` | The token policy is read again before tokens are deleted, because deletion cannot be undone |

## Related

- [Profiling Mode](profiling-mode.md) — how findings are collected and shown
- [Profiling Findings](algorithms/profiling-findings.md) — the exact rules, the fingerprint and the SQL shape
