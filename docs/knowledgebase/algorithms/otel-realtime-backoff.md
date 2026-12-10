---
type: "Algorithm"
title: "OTEL realtime backoff"
description: "How the hook's OTEL receiver paces, encodes and steps down its realtime batches: backoff after failures, the zstd → gzip → plain ladder, the 1 h latch and the intermediary (WAF) rules."
tags: [algorithm]
generated: { by: "agent:claude", at: "2026-12-10T21:00:00+04:00" }
reviewed: no
reviewer: none
---

# OTEL realtime backoff

## Purpose

The hook's OTEL receiver sends the session's telemetry to Log Hub in realtime batches (about one
POST every 5 s). When the server is slow or unreachable, the receiver must not hammer it: after
each failed send it waits longer, up to a minute, and goes back to the normal pace after the
first success. The regular chunk upload is unaffected, so nothing is lost while it waits.

A batch can also be refused by something **in front of** Log Hub — a WAF that blocks plain bodies
by content, or one that blocks compressed bodies, or a proxy that strips `Content-Encoding`. Such a
refusal must not switch realtime off for an hour (it did before): the same body goes out once more
in another encoding, and only a batch refused in every encoding is dropped (it still arrives by
chunk). Plan 2026-12-10-otel-loss-waf-heal (FR-1, FR-2, FR-10).

## Code

- Implementation: `hook/.claude/telemetry_tool/otel-receiver.js` — `nextRealtimeDelay`
  (`RT_BACKOFF_BASE_MS` = 5000, `RT_BACKOFF_MAX_MS` = 60000); `realtimeEncodingLadder`,
  `nextRealtimeEncoding`, `classifyRealtimeAnswer` / `realtimeEncodingRetry`,
  `isBlockedRealtimeLadder`, `decideRealtimeAnswer`, `realtimeSuccessMemory`,
  `nextIntermediaryStreak`, `shouldLogIntermediary`, `realtimeSnippet`,
  `hasRealtimeZstdContentSize` / `encodeRealtimeBody`. `sendRealtimeBatch` runs the ladder loop,
  `applyRealtimeResult` applies the final action.
- Twins: the "who answered" rule (`isLogHubError`, `encodingRetry`) is the receiver-local copy of
  `upload-logs.js`, pinned by [hook-upload-skip](hook-upload-skip.md). The ladder here mirrors the
  upload side's (`encodingLadder`, `nextLadderEncoding`, `isBlockedLadder`) with the realtime status
  set and its own latch.
- Test: `hook/.claude/telemetry_tool/__tests__/otel-realtime.algo.test.js`.

## Rules

1. `failures` is the number of consecutive failed sends (a 5xx, a timeout or a network error);
   a success resets it to 0. A value that is not a finite number, or is 0 or negative, counts as
   0; a fraction is cut to its whole part.
2. `delay = min(RT_BACKOFF_BASE_MS · 2^failures, RT_BACKOFF_MAX_MS)`
   = `min(5000 · 2^failures, 60000)` milliseconds. The exponent is bounded at 30 before the
   power, which is far beyond the cap anyway.
3. **Ladder.** A loopback target (`localhost`, `*.localhost`, `127.x`, `::1`) is sent plain only.
   Otherwise, whatever the batch size: zstd → gzip → plain when the channel's last Log Hub answer
   advertised zstd (`X-LogHub-Accept-Encoding`), zstd is not refused (rule 8) and this Node has
   `zlib.zstdCompressSync`; else gzip → plain. The receiver's zstd is one-shot with the pledged
   size and must declare `Frame_Content_Size` (FCS flag, or Single_Segment); a frame without it is
   sent gzip instead.
4. **Next encoding.** After a refusal the same body goes out in the next ladder entry not yet
   tried for it; a refused plain body falls back to gzip when gzip is in the ladder and untried.
   Each encoding is sent at most once per batch.
5. **Who refused.** On top of the shared `encodingRetry` with the realtime status set
   400 / 401 / 403 / 404 (`realtimeEncodingRetry`): a non-Log-Hub answer with one of those statuses
   is an **intermediary** → next; a 415 to a compressed body, and **any** Log Hub 400 to a
   compressed body (`Malformed <enc>`, or the JSON-parse 400 of an older server behind a proxy that
   strips `Content-Encoding`) are **encoding refusals** → next. A Log Hub 400 to plain, and every
   other status, is not stepped over. A Log Hub answer is a non-2xx JSON body with a numeric
   `statusCode` (a cap-truncated body that starts with `{` and carries `"statusCode": <n>` counts).
6. **Blocked.** A batch whose ladder is exhausted is dropped (counted once in `droppedLines`). It
   is dropped **as blocked** when every step was an intermediary or an encoding refusal and at
   least one was an intermediary; otherwise it is a plain drop (`rt-rejected`).
7. **Latch.** A success after at least one refused step latches the encoding that passed for
   `RT_ENCODING_LATCH_MS` = 1 h: a latched plain sends plain → gzip, a latched gzip gzip → plain.
   A first-step success changes nothing. An expired latch falls back to rule 3.
8. **zstd refusal.** An encoding refusal of zstd (rule 5), or an intermediary refusal of zstd
   followed by a success in another encoding, sets `zstdRefusedUntil = now + 24 h`; meanwhile the
   advertisement is ignored. The advertisement is learnt only from Log Hub answers (2xx or a Log Hub
   error); a missing header there means an older server (no zstd). Intermediary answers never touch
   it. A target change (new signature) clears the latch, the advertisement, the refusal, the
   streak and the log throttle.
9. **Streak.** A batch dropped as blocked adds one to `intermediaryStreak`; a batch that ends on a
   2xx, or met any Log Hub answer, resets it; anything else (a timeout, a proxy 5xx) leaves it. At
   `RT_INTERMEDIARY_DISABLE_STREAK` = 10 the channel is disabled for `RT_DISABLE_MS` = 1 h with the
   reason `blocked by an intermediary`, and the streak restarts at 0.
10. **Other answers (as before).** 2xx → accept. A Log Hub 401 / 403 / 404 → disable for 1 h
    (an intermediary's never gets here: rule 5). 409 → stop the session. 413 → half size once,
    then drop. A bad URL → disable. A 5xx, timeout or network error → requeue with the same
    `batchSeq` and back off (rules 1–2). Any other 4xx → drop.
11. **Log throttle.** At most one `rt-intermediary` line per channel per status per
    `RT_INTERMEDIARY_LOG_MS` = 1 h.
12. **Snippet.** The `rt-intermediary` line quotes the first `RT_SNIPPET_MAX_BYTES` = 200 bytes of
    the answer on one line: runs of whitespace that hold a line break or tab become one space,
    other control characters (and U+2028 / U+2029) become `\xNN`, and the result is cut to at most
    200 UTF-8 bytes without splitting a character.

## Edge cases

- No failure yet: RB-01; negative, fractional and non-number counts: RB-08, RB-09, RB-10.
- Doubling: RB-02, RB-03, RB-04; the last value under the cap: RB-04; capped: RB-05, RB-06.
- A huge count stays at the cap: RB-07.
- Ladder: advertised RB-L01; older server RB-L02; Node without zstd RB-L03; refused zstd RB-L04,
  refusal expired RB-L05; loopback RB-L06; latches RB-L07, RB-L08, latch expired RB-L09.
- Decision table: WAF to gzip / plain / zstd RB-A01–A04, RB-A23; encoding refusals RB-A05–A08,
  RB-A22 (truncated Log Hub body); exhausted ladders RB-A09 (drop), RB-A10, RB-A11 (blocked, mixed);
  Log Hub 401 / 403 / 404 disable RB-A12–A14; backoff RB-A15, RB-A16; bad URL RB-A17; 413 RB-A18,
  RB-A19; 409 RB-A20; 2xx RB-A21; a status outside the set RB-A24.
- Whole ladders: RB-S01–S07 (latch, zstd refusal, validation 400 costs one extra request, WAF
  then Log Hub 403).
- Streak: RB-T01–T07; log throttle: RB-G01–G03; snippet: RB-N01–N03; zstd frame size: RB-Z01–Z03.

## Examples

Rows (66): [`docs/algorithm-examples/otel-realtime-backoff.json`](../../algorithm-examples/otel-realtime-backoff.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- "No cap" -> RB-05.
- "Starts at 2^1 (10 s) for the first failure count 0" -> RB-01.
- "Rounds fractions up" -> RB-09.
- "Parses numeric strings" -> RB-10.
- "Negative exponent allowed" (2^-3) -> RB-08.
- "Any 403 disables the channel" (the pre-change rule) -> RB-A01, RB-A10.
- "Only a `Malformed <enc>` 400 steps down" (no realtime wrapper) -> RB-A07.
- "A 415 counts as an intermediary" -> RB-A05, RB-A06.
- "A latch on every success" -> RB-S03.
- "Plain never falls back to gzip" -> RB-A02, RB-S06.
- "A Log Hub step resets the streak of a blocked batch" -> RB-T07.
- "Disable at more than 10" -> RB-T03.

## Where the result is visible

Safe behaviour: the hook's `receiver.log` (`rt-intermediary`, `rt-disable … blocked by an
intermediary`, `rt-fail`, `rt-recovered`) and the server's request rate. While the receiver backs
off or drops a blocked batch, the OTEL tabs show realtime data later; the regular chunk upload
fills it in, and the server sees a dropped batch as `droppedLines`.
