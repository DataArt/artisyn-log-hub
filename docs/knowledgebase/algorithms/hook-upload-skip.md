---
type: "Algorithm"
title: "Hook upload skip: when a collected file is not re-sent"
description: "Decides whether the hook's full upload scan may skip a collected file because the old size manifest and the v2 manifest (size, pre-read mtime, params hash, tool-calls fingerprint) prove the same content was already uploaded with the same params; when a pending chunked upload may be resumed; for claude / claude-subagent transcripts, whether only the new complete lines may be sent as an append (planAppend, stateAfterFull, chooseAppendEncoding); and, for every upload, who answered a refusal (isLogHubError), the zstd → gzip → plain encoding ladder and its resend steps (encodingRetry, encodingLadder, nextLadderEncoding), the blocked-by-an-intermediary verdict and the server-encodings.json advertisement cache."
tags: [algorithm, hook, upload, manifest, encoding, waf]
generated: { by: "claude-code", at: "2026-12-10T21:00:00+04:00" }
reviewed: no
reviewer: none
---

# Hook upload skip: when a collected file is not re-sent

## Purpose

The `Stop` full scan collects every transcript, sub-agent log, backlog `artisyn` file and
`tool-calls` upload of the repo. Re-sending them all on every `Stop` costs bandwidth and server
CPU, so the hook skips a file it has provably already uploaded. Hook `3.1.0` and older judged that
by byte size alone (`.claude-logs.sent`), which misses a same-length rewrite, a late
`<agent>.meta.json` that changes the upload's params, and a same-size change of a `tool-calls`
source file. The v2 manifest adds those, and the rule below never skips a file whose upload could
differ from the last one. A missed skip costs one redundant upload (the server's hash skip absorbs
it); a wrong skip loses data, so every doubt resolves to "send".

## Code

- Implementation: `hook/.claude/telemetry_tool/upload-skip.js` — `decideUploadSkip`,
  `canResumePending`, `paramsSha256`, `readManifestV2` / `writeManifestV2` (temp + rename),
  `readManifestV1` / `writeManifestV1`, `recordScopedClaudeUpload`; append path:
  `hook/.claude/telemetry_tool/append-upload.js` — `planAppend`, `stateAfterFull`,
  `chooseAppendEncoding` (the orchestrator `uploadWithAppend` is pipeline behaviour, not
  table-tested), with the record count from `ndjson-sanitize.js` `sanitizeNdjson().records`.
- Callers: `send-logs-hook.js` `runUpload` → `processFile` (the skip test, adoption, recording
  and pruning of both manifests) and the `tool-calls` collection (assemble only when not skipped);
  `runSessionEndFlush` and `prompt-upload-hook.js` (`recordScopedClaudeUpload`);
  `upload-logs.js` (`canResumePending`, pending-file resume); `uploadWithAppend` is called by the
  `Stop` scan's `processFile`, the `SessionEnd` flush and `prompt-upload-hook.js` for `claude` /
  `claude-subagent` only.
- `tool-calls` fingerprint: `tool-wrap-records.js` `toolCallsFingerprint` (sha256 of the sorted
  `relativeName\tsize\tmtimeMs` lines of `calls/*`, `breaker/*`, `preflight.json`);
  `toolCallsSourceSize` (Σ(size+1) of the same files) stays the old manifest's number.
- Encoding ladder and "who answered" rule: `hook/.claude/telemetry_tool/upload-logs.js` —
  `isLogHubError`, `classifyEncodingAnswer` / `encodingRetry`, `refusalEffects`,
  `encodingLadder`, `nextLadderEncoding`, `chunkedEncodingStep`, `isBlockedLadder`,
  `ladderSuccessMemory`, `nextServerEncodingsEntry` / `serverEncodingsView`,
  `hasZstdFrameContentSize` / `zstdCompressWithSize`, `slicesFitLadder`, the pending record
  (`writePendingUploads` / `readPendingUploads`); orchestration (not table-tested):
  `sendOnLadder` (single upload and append delta) and `uploadFileChunked`.
- Design: task `docs/tasks/todo/2026-11-23-session-logs-streaming/` (FR-7, DD-26); append:
  task `docs/tasks/todo/2026-11-24-traffic-optimization/` (DD-12 to DD-16); encodings: task
  `2026-12-10-otel-loss-waf-heal` (FR-1 to FR-3, FR-10); pipeline:
  [../hook-system-overview.md](../hook-system-overview.md) § "Upload pipeline".
- Twins: `isLogHubError` and `encodingRetry` have a built-ins-only copy in `otel-receiver.js`
  (the receiver requires no other hook module); the `logHubError` / `encodingRetry` rows run
  against both.
- Test: `hook/.claude/telemetry_tool/__tests__/upload-skip.algo.test.js`.

## Input and output

Every row has `input.kind`; a JSON `null` stands for an absent value.

| `kind` | Call | Compared |
|---|---|---|
| `skip` | `decideUploadSkip({isCurrentArtisyn, oldSize, v2, statSize, statMtimeMs, paramsSha256, fp?})` | `{skip, adopt}` |
| `resume` | `canResumePending(entry, totalSize, sha256)` | `{resume}` |
| `params` | `paramsSha256(params) === paramsSha256(other)` | `{equal}` |
| `append` | `planAppend({buf, state, appendOff, pendingChunked})` | `{kind, reason?, startLine?, delta?, newState?}` |
| `append-state` | `stateAfterFull(buf)` | `{state}` |
| `append-encoding` | `chooseAppendEncoding({gzipUnsupported, loopback, zstdAdvertised?, zstdAvailable?, zstdRefused?})` | `{encoding}` |
| `logHubError` (twin) | `isLogHubError(status, body)` | `{logHub}` |
| `encodingRetry` (twin) | `encodingRetry(sentEncoding, status, body, statusSet)` | `{retry}` |
| `refusal` | `classifyEncodingAnswer(...)` + `refusalEffects(sentEncoding, cls)` | `{retry, latchGzip, refuseZstd}` |
| `ladder` | `encodingLadder({loopback, gzipUnsupported, zstdAdvertised, zstdAvailable, zstdRefused})` | `{ladder}` |
| `ladder-next` | `nextLadderEncoding(ladder, current, tried)` | `{next}` |
| `chunked-step` | `chunkedEncodingStep(from, to)` | `{step}` |
| `blocked` | `isBlockedLadder(answers classified with statusSet)` | `{blocked}` |
| `ladder-success` | `ladderSuccessMemory(intermediaryRefused, successEncoding)` | `{refuseZstd, latchGzip}` |
| `encodings-observe` | `nextServerEncodingsEntry(prev, answer, now)` | `{entry}` |
| `encodings-view` | `serverEncodingsView(entry, now)` | `{zstdAdvertised, zstdRefused}` |
| `zstd-fcs` | `hasZstdFrameContentSize(bytes of hex)` | `{fcs}` |
| `zstd-own` | `hasZstdFrameContentSize(zstdCompressWithSize(text))` (skipped on a Node without zstd) | `{fcs}` |
| `slices-fit` | `slicesFitLadder(slices, ladder)` | `{fit}` |
| `pending-record` | `writePendingUploads` then the raw file and `readPendingUploads` | `{hashKeys, encodings, resumeSha256}` |

- `oldSize`: the `.claude-logs.sent` number of the file's manifest key.
- `v2`: the `.claude-logs.sent.v2` entry `{size, mtimeMs, paramsSha256, fp?}`.
- `statSize` / `statMtimeMs`: a stat of the file taken before the read. For `tool-calls`,
  `statSize` is Σ(size+1), `statMtimeMs` is 0 (ignored) and `fp` the fingerprint.
- `adopt`: record the v2 entry from the current stat (the old manifest alone proved the upload).
- Append state (`AppendState`): `{bytes, lines, sha256}` — stored on a v2 entry as
  `appendBytes` / `appendLines` / `appendSha256`: the server holds the file's raw bytes
  `[0, bytes)` as `lines` records, and `sha256` is the sha256 hex of exactly those raw bytes.
  `readManifestV2` keeps the three only when all three are valid (integers ≥ 0, 64 lowercase
  hex), otherwise it drops them and the entry stays valid. A call site passes no state when the
  entry's `paramsSha256` differs from the current one (`appendStateForEntry`).
- `buf`: the raw file bytes as read. In the rows, `file` is UTF-8 text and `state.sha256Of` is
  the text whose sha256 the test puts into `state.sha256`.
- `newState`: the append state to store after this step; the test also checks
  `newState.sha256 === sha256(file[0, newState.bytes))`.
- `records` (from `sanitizeNdjson`): the number of non-blank lines that parse as JSON — what the
  server's tolerant parser adds to `jsonb_array_length`.

## Rules

1. The current session's own `artisyn` file → send, never adopt (its body carries per-run
   prepends the on-disk file does not reflect).
2. No old manifest number → send.
3. No v2 entry and `oldSize === statSize` → skip and adopt.
4. A v2 entry → skip (no adopt) only when all hold, else send:
   a. `oldSize === v2.size === statSize`;
   b. `v2.mtimeMs === statMtimeMs`;
   c. `v2.paramsSha256 === paramsSha256`;
   d. when `fp` is given, `v2.fp === fp` (a missing `v2.fp` differs).
5. Anything else (no v2 entry and a different size) → send.
6. **Resume**: `canResumePending` is true only when the pending entry has a non-empty `sha256`
   equal to the body's, the same `totalSize`, and `nextChunkIndex < totalChunks`. A legacy entry
   without `sha256` is never resumed — the upload restarts with a new `uploadId`. A slice may be
   `enc: 'zstd'` (kept as is, never normalised); a record with any zstd slice stores its hash as
   `sha256z` instead of `sha256` (read back as the record's hash), so an older hook — which knows
   no zstd and never resumes a record without `sha256` — restarts it instead of resending zstd
   slices as plain. A record is also resumed only when every slice encoding is in the body's
   current ladder (`slicesFitLadder`, rule 13); otherwise it restarts under a new `uploadId`.
7. **Params hash**: sha256 hex of `JSON.stringify([type, sessionId, parentSessionId||'',
   workflowRunId||'', agentDescription||'', workflowPhase||''])` — positional, absent = null =
   `''`.
8. **Append plan** (`planAppend`), in order; the first that matches decides. `full` means the
   caller runs its normal full upload; `none` means no request:
   a. no `state` → `{kind:'full', reason:'no-state'}`;
   b. `appendOff` (404 cooldown for this server) → `full`, `'append-off'`;
   c. `pendingChunked` (`.claude-logs.pending` has an entry for this key) → `full`,
      `'pending-chunked'`;
   d. `buf.length < state.bytes` → `full`, `'shorter'`;
   e. `sha256(buf[0, state.bytes)) ≠ state.sha256` → `full`, `'hash-changed'`;
   f. `end = buf.lastIndexOf(0x0a) + 1` (just past the last newline; 0 when there is none). If
      `end ≤ state.bytes` → `{kind:'none', newState: state}` (no new complete line — a partial
      last line waits for its newline);
   g. `s = sanitizeNdjson(buf[state.bytes, end))`, `newState = {bytes: end, lines: state.lines +
      s.records, sha256: sha256(buf[0, end))}`;
   h. `s.records === 0` (only blank or malformed lines were added) → `{kind:'none', newState}`;
   i. otherwise → `{kind:'append', startLine: state.lines, delta: s.body, records: s.records,
      newState}`. `delta` is the sanitized text of the new complete lines only (malformed lines
      dropped, as the server would drop them).
9. **State after a full upload** (`stateAfterFull`): `end = buf.lastIndexOf(0x0a) + 1`. If the
   bytes after `end`, trimmed, are non-blank and `JSON.parse` accepts them → `null` (the full
   body carried a record after the last newline that the line counter cannot place, so the next
   upload is a full one again). Otherwise → `{bytes: end, lines:
   sanitizeNdjson(buf[0, end)).records, sha256: sha256(buf[0, end))}` (an unparseable tail is a
   torn line the server dropped too).
10. **Delta encoding** (`chooseAppendEncoding`): the first entry of the delta's ladder (rule 13),
    regardless of size — the old 16 KB threshold and "only if smaller" check are gone. Plain for
    a loopback server or while gzip is latched; zstd when advertised, not refused and available;
    gzip otherwise.
11. **Who answered** (`isLogHubError(status, body)`, run on the raw answer body capped at 64 KiB,
    never on the 500-char log snippet): true when the status is non-2xx and the body parses as JSON
    with a numeric `statusCode`. A body the cap cut off counts as Log Hub when it starts with `{`
    and carries a numeric `"statusCode"` field — never an intermediary on parse failure alone.
    Anything else (a WAF's HTML page, a proxy's text or JSON without `statusCode`) is an
    intermediary.
12. **Ladder step** (`encodingRetry(sentEncoding, status, body, statusSet)` → `'next'` | null),
    first match wins: a 415 to zstd or gzip → `'next'`; a Log Hub 400 whose `message` is exactly
    `Malformed <sentEncoding> request body` (zstd or gzip) → `'next'`; any other Log Hub answer
    (validation 400s such as `Unknown uploadId` or `Invalid … query parameter`, 401, 403, 413) →
    null; an intermediary answer whose status is in `statusSet` → `'next'` to any encoding;
    anything else → null. The upload side's set is 400 / 401 / 403 / 415, the realtime side's
    400 / 401 / 403 / 404. `encodingRefusal` (`classifyEncodingAnswer`) is the 415 and the
    `Malformed` cases; `intermediary` is a non-Log Hub answer with a status in the set.
13. **Ladder** (`encodingLadder`): loopback → `[identity]`. Otherwise `zstd` first when the server
    advertised it (rule 17), it is not refused and the Node has `zlib.zstdCompressSync` and its
    one-shot frame declares `Frame_Content_Size` (`hasZstdFrameContentSize`: FCS flag or
    Single_Segment in byte 4); then `gzip, identity` — or `identity, gzip` while gzip is latched
    off for the run. A zstd body whose frame has no declared size is sent gzip (the server's
    synchronous 413 needs it).
14. **Next encoding** (`nextLadderEncoding(ladder, current, tried)`): the first ladder entry after
    `current` not tried for this body; a refused plain body falls back to gzip when the ladder has
    gzip and gzip was not tried (never for loopback, whose ladder has no gzip). Null = exhausted:
    at most two resends.
15. **Chunked step** (`chunkedEncodingStep`): to a less compact encoding (zstd → gzip,
    gzip → plain, zstd → plain) the whole file restarts under a new `uploadId`, re-planned for the
    new encoding (at most 2 restarts per call); to a more compact one (plain → gzip) the same
    `chunkIndex` is resent gzipped, never stopped by the gzip latch. The slice planner keeps its
    ratio per encoding in `gzip-stat.json` (`ratio` for gzip, `zstd.ratio` for zstd).
16. **Verdict and memory**: an exhausted ladder is `blockedByIntermediary` (`isBlockedLadder`)
    when every step was an intermediary or an encoding refusal and at least one an intermediary;
    the upload result then carries `blockedByIntermediary: true`. An encoding refusal of gzip
    latches gzip off for the run, of zstd sets `zstdRefusedUntil = now + 24 h` for the server
    (`refusalEffects`). After a success, an intermediary refusal of zstd followed by a gzip pass
    refuses zstd too, and an intermediary refusal of gzip followed by a plain pass latches gzip
    (`ladderSuccessMemory`).
17. **Advertisement cache** (`<telemetryDir>/server-encodings.json`, `{v: 1, servers: {[serverUrl]:
    {encodings, seenAt, zstdRefusedUntil?}}}`, written temp + rename with the helpers shared with
    `append-off.json`): `nextServerEncodingsEntry` updates an entry only from a Log Hub answer
    (2xx or `isLogHubError`) of `/api/v2/logs*` — the `X-LogHub-Accept-Encoding` list, or `gzip`
    when the header is missing (older server); an intermediary answer leaves it unchanged. An
    unchanged advertisement is re-stamped at most hourly, and a live `zstdRefusedUntil` is kept.
    `serverEncodingsView`: advertised only within 24 h of `seenAt`; while refused, the
    advertisement is ignored. A missing or corrupt file means gzip only.

Recording (not table-tested, pipeline behaviour): after a successful upload both manifests get the
key — the old one the read byte length (Σ for `tool-calls`), v2 `{size: read length, mtimeMs:
pre-read mtime, paramsSha256, fp?}` — and both are written in the same flush and pruned by the
same rule. `claude-otel` chunks are deleted after upload and never get a v2 entry. The scoped
paths (`UserPromptSubmit` background upload, `SessionEnd` flush) record only the current session's
`claude` transcript, only after a 201 and only when `sanitizeNdjson` dropped no line.

Append recording (pipeline behaviour): after an append `none` or a 2xx the v2 entry gets `size` =
read length plus `newState` as the three append fields; after a full upload it gets
`stateAfterFull(buf)` (none when that is `null`, or when the answer's `failedUploads` names this
file). An append 2xx whose `failedUploads` names this file is followed by a full upload at once
(reason `failed-feedback`). The scoped paths pass the state as the 5th argument of
`recordScopedClaudeUpload`.

## Edge cases

- Adoption on the first run of the new hook: US-01, US-13 (`tool-calls`).
- Never uploaded: US-03; v2 without an old entry: US-09.
- Same-length rewrite: US-05; late `.meta.json`: US-06, US-23.
- Size disagreements: old vs v2 US-07, both vs stat US-08, growth without v2 US-02.
- `tool-calls`: equal US-10, rewritten source US-11, v2 without `fp` US-12.
- Current artisyn: US-14, US-15.
- Resume: equal US-16, body changed US-17, legacy entry US-18, size US-19, finished US-20,
  none US-21.
- Params hash normalisation: US-22; positional: US-24.
- Append plan fallbacks: no state US-25, append off US-26, pending chunked US-27, shorter file
  US-28, changed prefix US-29.
- Append plan without a request: no growth US-30, only a partial last line added US-31, only
  blank / malformed lines added (state still advances) US-32.
- Append plan deltas: a normal delta US-33, a delta after a blank and a torn line in the prefix
  (`startLine` counts only parsed records) US-34, CRLF line ends US-35.
- State after a full upload: ends with a newline US-36, parseable partial tail (`null`) US-37,
  unparseable partial tail US-38, blank lines US-39.
- Delta encoding: a small delta gzipped US-40, zstd advertised US-41, gzip latched US-42,
  loopback US-43, zstd refused US-44, Node without zstd US-45.
- Who answered: Log Hub JSON US-46, US-54; WAF HTML US-47; long Log Hub error US-48; cut off
  with / without `statusCode` US-49 / US-50; 2xx US-51; proxy text US-52; JSON without
  `statusCode` US-53.
- Ladder step: malformed gzip / zstd US-55, US-56; wrong encoding named US-57; validation 400s
  US-58, US-59, US-71; malformed to plain US-60; 415s US-61 to US-63, US-70; intermediary 403
  US-64, US-65; 404 in each status set US-66, US-67; Log Hub 401 US-68; 413 US-69; truncated Log
  Hub 403 US-72; 500 US-73.
- Refusal effects: US-74 to US-78. Ladder: US-79 to US-85. Next encoding: US-86 to US-93.
  Chunked step: US-94 to US-97. Blocked: US-98 to US-102. Success memory: US-103 to US-106.
- Advertisement cache: US-107 to US-113; view US-114 to US-117. zstd frame size: US-118 to
  US-122. Pending record: ladder fit US-123 to US-125, `sha256z` US-126, `sha256` US-127.

## Examples

Rows of kind `append` give `input` `{kind:'append', file, state: null | {bytes, lines,
sha256Of}, appendOff, pendingChunked}` and `expected` `{kind, reason?, startLine?, delta?,
newState?: {bytes, lines}}`; kind `append-state` gives `{kind:'append-state', file}` →
`{state: null | {bytes, lines}}`; kind `append-encoding` gives `{kind:'append-encoding',
gzipUnsupported, loopback, zstdAdvertised?, zstdAvailable?, zstdRefused?}` → `{encoding}`. In
the `body` of the twin / `refusal` / `blocked` rows, `{{pad:N}}` stands for N `x` characters and
`truncateAt` cuts the body after that many characters (the raw-body cap).

Rows (127): [`docs/algorithm-examples/hook-upload-skip.json`](../../algorithm-examples/hook-upload-skip.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- mtime not compared → US-05.
- Params hash not compared → US-06.
- Only `v2.size === statSize` checked (old manifest ignored) → US-07.
- `fp` ignored → US-11, US-12.
- Adoption without the old-size check → US-02.
- Current artisyn exemption dropped → US-14.
- Resume on size alone (the pre-3.2.0 rule) → US-17, US-18.
- Params joined without positions (e.g. concatenated non-empty values) → US-24.
- Prefix hash not checked (only the length) → US-29.
- Delta cut at the end of the buffer instead of the last newline (a partial line sent) → US-31.
- `startLine` counted as raw newlines instead of parsed records → US-34.
- `newState` not advanced when the added lines hold no record → US-32.
- `stateAfterFull` ignoring a parseable tail → US-37.
- A size threshold kept on the delta encoding → US-40.
- The rule run on the 500-char snippet instead of the raw body → US-48, US-71.
- A cut-off body classed as an intermediary on parse failure → US-49, US-72.
- `Malformed` matched by prefix / any encoding instead of exactly the sent one → US-57, US-60.
- Every Log Hub 400 treated as an encoding refusal (the 3.7.1 heuristic) → US-58, US-59.
- The gzip latch stopping the plain → gzip fallback → US-89, US-90.
- A step to a less compact encoding resent per slice instead of restarting → US-94, US-95.
- Blocked without an intermediary step → US-99.
- An intermediary answer updating the advertisement cache → US-109.
- The advertisement trusted while zstd is refused → US-85, US-116.
- A zstd slice normalised to plain in the pending record, or its hash stored as `sha256` → US-126.
