---
type: "Algorithm"
title: "Hook blocked OTEL chunks"
description: "How the hook records OTEL chunks that a WAF or proxy refused in every encoding, retries them with a capped backoff (at most 20 per run), re-spreads them after a hook or server change, keeps them from the prune and bounds them on disk."
tags: [algorithm, hook, otel, upload, waf]
generated: { by: "agent:claude", at: "2026-12-10T23:30:00+04:00" }
reviewed: no
reviewer: none
---

# Hook blocked OTEL chunks

## Purpose

A WAF or proxy in front of Log Hub can refuse an OTEL chunk by its content in every encoding
(plain, gzip, zstd). Without a record such a chunk is re-sent on every run forever, keeps the
upload job retrying and is finally deleted by the retention prune — silent telemetry loss. The
hook records it instead, retries it rarely, keeps it, bounds it on disk and tells the user.

## Code

- Implementation: `hook/.claude/telemetry_tool/otel-blocked.js` (`blockedBackoffMs`,
  `normalizeBlockedFile`, `dueBlockedPaths`, `respreadBlocked`, `recordBlockedAttempt`,
  `splitMissing`, `diskGuardVictims`, `formatBlockedSummary`, `blockedRecommendationText`, the file
  I/O and `openBlockedRun`); callers `send-logs-hook.js` (`runUpload` — `Stop` and `--run-job`,
  `runOtelSweep` — `--otel-sweep`, `pruneOtelDir`).
- Twins: `otel-receiver.js` `dueBlockedPaths`, `OTEL_BLOCKED_FILE`, `BLOCKED_PER_RUN` (the receiver
  requires no other hook module), used by its `hasPendingChunks`.
- Test: `hook/.claude/telemetry_tool/__tests__/otel-blocked-chunks.algo.test.js`.

## Input and output

The file is `<otelDir>/otel-blocked.json`:
`{ v: 1, hookVersion, serverUrl, records: { [path]: { path, reason, status, snippet, attempts,
firstBlockedAt, nextAttemptAt, sizeBytes } } }`. `path` is the chunk path relative to `otelDir`
with `/` (`<sessionId>/<epochMs>-<seq>.jsonl`); times are epoch ms. Rows use
`now` = 1800000000000.

| `kind` | Function | Output |
|---|---|---|
| `constants` | both twins' `OTEL_BLOCKED_FILE`, `BLOCKED_PER_RUN` | the two values |
| `backoff` | `blockedBackoffMs(attempts)` | `{delayMs}` |
| `due` | `dueBlockedPaths(file, now)` (both twins) | `{paths}` |
| `respread` | `respreadBlocked(normalizeBlockedFile(file), {hookVersion, serverUrl, now, random})` | `{respread, records: {path: {attempts, nextAttemptAt}}}` |
| `record` | `recordBlockedAttempt(prev, attempt)` | the record |
| `guard` | `diskGuardVictims(records, now)` | `{victims}` |
| `missing` | `splitMissing(records, existing)` | `{kept, dropped}` |
| `normalize` | `normalizeBlockedFile(raw)` | `{hookVersion, serverUrl, keys}` |
| `pending` | receiver `hasPendingChunks(otelDir, now)` on a temp dir | `{pending}` |
| `summary` | `formatBlockedSummary(s)` | `{line}` |
| `recommendation` | `blockedRecommendationText(s)` | `{text}` |

## Rules

1. **Reading.** Anything that is not an object with `v === 1` and an object `records` reads as no
   records (a missing or corrupt file means "no records"). A record that is not an object (a string,
   a number, an array) is ignored. `hookVersion` / `serverUrl` that are not strings read as null.
2. **Recording a blocked attempt** (`recordBlockedAttempt`). Only an OTEL chunk whose upload result
   has `blockedByIntermediary` (every step of its encoding ladder refused by an intermediary or an
   encoding refusal, at least one intermediary — `hook-upload-skip.md`) gets a record; transcripts
   never do, and nothing goes into `.claude-logs.sent` / `.sent.v2`. `attempts = prev.attempts + 1`
   (a new record: 1); `firstBlockedAt` is kept (new: `now`); `nextAttemptAt = now +
   blockedBackoffMs(attempts)` with
   `blockedBackoffMs(n) = min(BLOCKED_BACKOFF_START_MS · 2^(k−1), BLOCKED_BACKOFF_CAP_MS)`,
   `k = max(1, floor(n))`, `BLOCKED_BACKOFF_START_MS` = 3600000 (1 h), `BLOCKED_BACKOFF_CAP_MS` =
   86400000 (24 h). `reason` (≤ 300 chars), `status` and `sizeBytes` are the latest; `snippet` is
   the answer's logging snippet on one line (whitespace runs → one space, other control characters
   → `\xNN`), trimmed, cut to 200 chars.
3. **Due selection** (`dueBlockedPaths`). A record is due when `nextAttemptAt ≤ now`; a record
   without a finite `nextAttemptAt` counts as 0 (due first). Due records are ordered by
   `nextAttemptAt` ascending, then by path, and at most `BLOCKED_PER_RUN` = 20 are returned. A run
   attempts only those; every other recorded chunk is left out of the run.
4. **Re-spread** (`respreadBlocked`). When the file's `hookVersion` or `serverUrl` differs from the
   current hook version / server URL (a file without them counts as different), the backoff resets:
   for each record in path order, with `r = random()` clamped to `[0, 0.999999]`,
   `attempts = 0` and `nextAttemptAt = now + BLOCKED_RESPREAD_MIN_MS + floor(r ·
   (BLOCKED_RESPREAD_MAX_MS − BLOCKED_RESPREAD_MIN_MS))` with `BLOCKED_RESPREAD_MIN_MS` = 60000 and
   `BLOCKED_RESPREAD_MAX_MS` = 86400000 — never "now", always within the next 24 h, so a hook
   rollout causes no burst. The file is then stamped with the current values. `respread` is true
   only when at least one record was re-spread.
5. **Missing chunks** (`splitMissing`). At the start of every run, records whose chunk is not in the
   run's chunk listing are dropped.
6. **Disk guard** (`diskGuardVictims`, a breakage guard far above honest use). Records are sorted by
   `firstBlockedAt` ascending (missing → `now`), then path. Walking that order: a record with
   `now − firstBlockedAt > BLOCKED_GUARD_MAX_AGE_MS` (7776000000, 90 days) is a victim; otherwise,
   while the remaining total `sizeBytes` is `> BLOCKED_GUARD_MAX_BYTES` (1073741824, 1 GiB) the
   record is a victim; the walk stops at the first record that is neither. The run deletes the
   victims' chunk files and records and writes one `hook.log` line per deletion.
7. **Sweep gate** (receiver `hasPendingChunks`). A `*.jsonl` chunk under `<otelDir>/<session>/` is
   pending when it has no (object) record or its path is among `dueBlockedPaths(file, now)`. A
   chunk with a not-yet-due record is not, so the minute sweep starts no uploader just to skip it.
   `.tmp` files are never chunks; a corrupt file means no records.
8. **Run summary.** Each upload run that has records, attempts or deletions writes
   `blocked: n chunks, x MB, k attempted` (`k` = recorded chunks attempted this run; `, d deleted
   (y MB) — limit reached` and `— last answer: <snippet>` when present) to `hook.log`, and upserts
   the `otel-chunks-blocked` recommendation with the count, size and guard deletions; with no
   records and no deletions the recommendation is removed. `MB` = bytes / 1048576 with one decimal.
9. **Run outcome.** A chunk blocked this run and a recorded chunk left out of the run count in the
   run result's `blocked` bucket only; `classifyRunOutcome` ignores it (`upload-job-queue.md`
   rule 8), so blocked chunks never send a job to `failed/` or keep it retrying. A recorded chunk
   that uploads loses its record; a recorded chunk that fails for any other reason keeps its record
   unchanged and is counted by today's retryable / permanent rule. The file is written once per
   run, atomically (temp file + rename), and only when something changed.

## Edge cases

- Corrupt, unknown-schema, array or missing file: OB-15, OB-16, OB-17, OB-60, OB-61, OB-74;
  non-object records: OB-18, OB-62.
- Due exactly at `now`: OB-11; ties: OB-13; no `nextAttemptAt`: OB-14; nothing due: OB-19; the
  20-per-run bound: OB-12.
- Backoff growth, cap and `n < 1`: OB-02 … OB-07; through a record: OB-30 … OB-32.
- Re-spread at both window ends and a clamped draw: OB-20, OB-22, OB-25; URL change and draw order:
  OB-23; unchanged: OB-24; empty: OB-26; a file without stamps: OB-27.
- Guard at exactly 90 days and exactly 1 GiB: OB-41, OB-43; size: OB-42, OB-44; the age victim
  also frees the size: OB-45; no age: OB-46.
- Sweep gate: OB-70 … OB-75.

## Examples

Rows of every `kind` above, with `now` = 1800000000000 and chunk paths like `s/a.jsonl`.
Rows (52): [`docs/algorithm-examples/hook-otel-blocked-chunks.json`](../../algorithm-examples/hook-otel-blocked-chunks.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- "the bound applied before sorting" (random 20 of 22) -> OB-12.
- "due with `<` instead of `≤`" -> OB-11.
- "re-spread starts at now" (a rollout burst) -> OB-20; "window end reachable" -> OB-25.
- "attempts kept on re-spread" -> OB-20, OB-23.
- "no backoff cap" -> OB-05, OB-32.
- "guard by newest first" -> OB-42; "age with `≥`" -> OB-41; "guard with `≥ 1 GiB`" -> OB-43.
- "the receiver's twin drifts from the module" -> OB-10 … OB-19 `[otel-receiver]`.
- "a not-due blocked chunk still wakes the sweep" -> OB-71.

## Where the result is visible

`<otelDir>/otel-blocked.json`; the `blocked: …`, `otel blocked: deleted …` and `otel blocked: …
re-spread` lines in the repo's `hook.log`; the `otel-chunks-blocked` entry in
`.artisyn/ai_work_dir/hook-recommendations.json` (and the hook-status event's `recommendations`);
the `run-job done: … blocked=n` line; chunks kept past `otelRetentionDays`.
