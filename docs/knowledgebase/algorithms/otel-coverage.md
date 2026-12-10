---
type: "Algorithm"
title: "OTEL coverage of a session"
description: "Sorts a session tree's transcript API calls into the disjoint OTEL coverage facts (missing before / after the OTEL start, unconfirmed realtime calls, late start) that explain a calculated cost above the telemetry cost."
tags: [algorithm, otel, cost]
generated: { by: "claude-code", at: "2026-12-10T20:00:00+04:00" }
reviewed: no
reviewer: none
---

# OTEL coverage of a session

## Purpose

When a session's calculated cost is above its telemetry (OTEL) cost, the cost hint says why:
OTEL started late (shape B), or calls are missing from telemetry, were only seen in realtime, or
OTEL chunks failed on the server (shape A). These facts come from
`GET /api/v1/repositories/:repoId/sessions/:sessionId/otel-coverage` (2026-12-10
otel-loss-waf-heal, FR-5); this doc is the classification behind it.

## Code

- Implementation: `server/src/logs/otel/otel-coverage.ts` (`computeOtelCoverage`). Its input is
  loaded by `server/src/logs/otel/otel-coverage.sql.ts` (`loadOtelCoverageInput`) and served by
  `OtelFactsReader.getSessionOtelCoverage` / `OtelFactsController`.
- Twins: none. The client (chunk "coverage hint") only renders the facts.
- Test: `server/src/logs/otel/otel-coverage.algo.spec.ts`.

## Input and output

`input` is `{ calls, otelStartAt, failedOtelChunks }`:

- `calls`: the tree's transcript API calls, one per request id —
  `{ requestId, callAt (ISO or null), costUsdMicros (integer string or null), confirmed, realtimeOnly }`.
- `otelStartAt`: the earliest `otel_calls.event_time` of the root (confirmed or not), null when
  the root has no OTEL call. Never an ingest time.
- `failedOtelChunks`: `otel_failed_chunks` records of the tree whose `user_id` is the tree owner's.

`expected` is the response's `facts`: `{ otelStartAt, firstTranscriptCallAt,
transcriptCallsMissingFromOtel: { beforeOtelStart, afterOtelStart }, otelStartedLate,
unconfirmedRealtimeCalls, failedOtelChunks }` (each bucket `{ calls, costUsdMicros }`), or `null`.

What the SQL does before this function (not table-tested here, covered by the contract row
`F25-session-coverage` and scenario `s-otel-01`):

- One row per request id of the live tree (`descendant_sessions`, root included). A request id
  recorded by several tree sessions keeps the **deepest** session's row, so a sidechain line in the
  main log is used only when the owning sub-agent log has no row for it.
- Cost per call: `tieredCallCostSql` with the `callTierRatesSql` lateral — the same per-call tier
  and fast-mode rule as `costBreakdown` — at the **owning session's** `session_stats.model`, as of
  the **root's** `sessionPriceDateSql`, rounded to integer micros. Unpriced model → null.
- `confirmed` = the root has an `otel_calls` row for the request id with the chunk bit
  (`OTEL_SOURCE_CHUNK_BIT`); `realtimeOnly` = it has rows for it, none with that bit.

## Rules

1. **No facts unless complete:** no calls, or any call with a null (or unparseable) `callAt` →
   `null`.
2. `firstTranscriptCallAt` = the earliest `callAt` of all calls (whatever their OTEL state).
3. A `confirmed` call is covered and counts in no bucket.
4. A `realtimeOnly` call counts in `afterOtelStart` **and** in `unconfirmedRealtimeCalls` — OTEL
   saw it, so it is never "before the start", even when its transcript line is slightly earlier
   than its own `api_request` event. `unconfirmedRealtimeCalls` is a subset of `afterOtelStart`,
   never added to it again.
5. Any other call (no OTEL row) counts in `beforeOtelStart` when `otelStartAt` is null or
   `callAt < otelStartAt`, else in `afterOtelStart`.
6. `otelStartedLate` = `{ otelStartAt, firstCallAt: firstTranscriptCallAt }` only when
   `beforeOtelStart.calls > 0`, `failedOtelChunks = 0` and `otelStartAt` is not null; else null.
   With failed chunks the first-calls gap may be lost data, so the client words it neutrally.
7. Bucket cost = the exact integer sum of the calls' `costUsdMicros`; a null cost counts as 0
   (the call is still counted). Costs are decimal strings, never floats.

Before + after are disjoint, and every non-confirmed call is in exactly one of them.

## Edge cases

- Shape B (late start): OC-01. Shape A (lost chunks, realtime goes on): OC-02.
- Full coverage, transcript time a second before the OTEL start: OC-03.
- NULL call time: OC-04. No request ids: OC-05.
- Late start with a failed chunk (neutral): OC-06.
- No OTEL at all; calls not in time order: OC-07.
- Realtime-only call before the start time: OC-08.
- Unpriced call; cost beyond 2^53: OC-09.

## Examples

Each row is one tree's calls with their OTEL state, the OTEL start and the failed-chunk count.
Rows (9): [`docs/algorithm-examples/otel-coverage.json`](../../algorithm-examples/otel-coverage.json) —
test data for the table test; each row's `note` derives `expected` from the rules above.

## Mutations

- Realtime-only calls classified by time like the rest → OC-08.
- `unconfirmedRealtimeCalls` added to `afterOtelStart` a second time → OC-02.
- `otelStartedLate` set despite failed chunks → OC-06.
- First call taken in input order instead of the earliest → OC-07.
- Facts returned with a null call time treated as "before" → OC-04.
- Costs summed as JS numbers → OC-09.

## Where the result is visible

API field `facts` of `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel-coverage`; the
session cost hint (header, Summary, Info → TOKENS & COST) shows the reasons with numbers.
