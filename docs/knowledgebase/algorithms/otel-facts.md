---
type: "Algorithm"
title: "OTEL facts: call structure, event time, call key, buckets, intervals, spans, query sources, account, tags"
description: "The OTEL tabs (repository, session, team) show what Claude Code's telemetry reports: every API call with its cost, where it came from (main thread, sub-agent, or a hidden call no transcript records), when it happened, and the trace spans of each turn; the same lines also give the session's user tags."
tags: [algorithm]
generated: { by: "claude:opus-5.5", at: "2026-12-17T15:00:00+04:00" }
reviewed: no
reviewer: none
---

# OTEL facts: call structure, event time, call key, buckets, intervals, spans, query sources, account, tags

## Purpose

The OTEL tabs (repository, session, team) show what Claude Code's telemetry reports: every API
call with its cost, where it came from (main thread, sub-agent, or a hidden call no transcript
records), when it happened, and the trace spans of each turn. The server turns the hook's raw
OTEL lines into `otel_calls`, `otel_spans` and 5-minute `otel_cost_buckets` rows. These pure
rules decide each row's values, so the realtime channel and the regular chunk upload produce
the same rows, and a call never lands in the wrong structure or bucket. The same lines' resource
attributes give the root session's user tags (`session_tags`, `source = 'otel'`).

## Code

- Implementation:
  - `server/src/logs/otel/otel-classify.ts` — `classifyOtelCall`, `isOtelCallProvisional`,
    `reclassCoveredSeq`,
    `bucketStart5m` (`OTEL_BUCKET_MS`), `pickOtelInterval`, `isValidOtelTimeZone`;
  - `server/src/logs/otel/otel-records.ts` — `resolveOtelEventTime`, `otelCallKey`,
    `extractOtelCalls`, `extractOtelAccount`, `sanitizeOtelBaseUrl`, `extractOtelSpans`,
    `extractOtelTags` (`OTEL_SPAN_ATTRIBUTES_MAX_BYTES`, `OTEL_TAG_DENY_PREFIXES`,
    `OTEL_TAG_MAX_KEY`, `OTEL_TAG_MAX_VALUE`, `OTEL_TAG_MAX_PAIRS` from `otel-facts.constants.ts`);
  - `server/src/logs/otel/otel-facts-writer.ts` — `applyOtelLines` → `upsertOtelTags` (the
    per-session cap across batches);
  - `server/src/logs/otel-chunk.ts` — `nullableTokenCountOf`, `cappedStringAttrOf`;
  - `server/src/logs/otel/otel-query-source-dictionary.ts` — `OTEL_VISIBLE_QUERY_SOURCES`,
    `lookupQuerySource`; `TRANSCRIPT_QUERY_SOURCES` and `TRANSCRIPT_QUERY_SOURCE_PREFIX` come from
    `server/src/logs/otel-cost.sql.ts`.
- Twins: none. The hook only forwards the lines; the client renders the server's rows.
- Test: `server/src/logs/otel/otel-facts.algo.spec.ts`.

## Input and output

A **line** is the object the hook's OTEL receiver writes to a chunk file and sends in a realtime
batch: `{ signal, receivedAt, resource, record }`. `resource` is a flat map of strings
(`service.version`). For `signal: "logs"` the `record` is an OTLP log record
(`body.stringValue`, `timeUnixNano`, `attributes`); for `signal: "spans"` it is an OTLP span
(`traceId`, `spanId`, `parentSpanId`, `name`, `startTimeUnixNano`, `endTimeUnixNano`,
`attributes`). OTLP attributes are a list of `{ key, value: { stringValue | intValue |
doubleValue | boolValue } }`. Times are ISO strings in the examples; `*UnixNano` values are digit
strings.

Every example row has `input.kind`, which picks the rule:

| `kind` | Input | Expected |
|---|---|---|
| `classify` | `inTree`, `inSubagentTranscript`, `querySource`, `treeHasRequestIds`, `provisional`, optional `requestStatus` | `{ structure }` |
| `provisional` | `firstSeq`, `transcriptSeq` (number or null) | `{ provisional }` |
| `reclassSeq` | `queuedSeq` (number or null), `transcriptSeq` (number or null), `stateSeq` | `{ coveredSeq }` |
| `eventTime` | `line` | `{ eventTime }` (ISO or null) |
| `callKey` | `calls: [{ requestId, record }]` | `{ keys }`, one per call |
| `bucket5m` | `time` | `{ bucketStart }` |
| `interval` | `from`, `to`, `scope` (`repository` / `session`) | `{ interval }` |
| `tz` | `tz` | `{ valid }` |
| `calls` | `lines` | `{ calls }`: every extracted call, listed fields only; `costUsdMicros` as a decimal string |
| `spans` | `lines` | `{ spans, skipped }`: every extracted span, listed fields only |
| `dictionary` | — | `{ visible, transcript }` |
| `querySource` | `name` | `{ description, hidden, known }` |
| `account` | `lines` | `{ account }`: `{ plan, seatType, provider, customBaseUrl, eventAt }` (ISO) or null |
| `baseUrl` | `raw` | `{ url }` (string or null) |
| `tags` | `lines` | `{ count, tags, first, last }` (listed fields only): `tags` = `[{ key, value }]` in order |

In `spans`, `calls`, `account`, `baseUrl` and `tags` rows a value `{"$repeat": ["x", 70000]}`
stands for the string of 70000 `x` characters, `{"$concat": [part, ...]}` for its parts joined,
and `{"$attrs": ["tag", 25, "v"]}` for the object `{ "tag1": "v", …, "tag25": "v" }` (the test
expands them in the input and in the expected values), so a large value fits in the doc.

## Rules

1. **Structure** (`classifyOtelCall`, DD-4). `agent` = `querySource` starts with `agent:`.
   - `inTree` (the call's request id is one of the tree's transcript request ids):
     `subagent` when `inSubagentTranscript` or `agent`, else `main`.
   - Else, when `treeHasRequestIds` is false **or** the call is `provisional` (the transcript
     has not caught up yet), the transcript fallback: `agent` → `subagent`; `querySource` in
     `TRANSCRIPT_QUERY_SOURCES` = `repl_main_thread`, `sdk` → `main`; anything else, `null`
     included → `hidden`.
   - Else, when `requestStatus` is `failed` or `cancelled` (Claude Code 2.1.349+: a try whose
     response broke or was stopped is its own call with its own request id and cost; only the
     retry reaches the transcript), the same transcript fallback, so the try's cost stays in the
     thread that made it. Any other value, `null` or absent (older versions) is a completed call.
   - Else (the transcript is complete and does not hold the call) → `hidden`, whatever the
     `querySource`. This is "equality at rest": once nothing is provisional, `hidden` is exactly
     the set of calls missing from the transcript.
2. **Provisional** (`isOtelCallProvisional`): `transcriptSeq` is null, or `firstSeq >
   transcriptSeq`.
   - 2a. **What a reclassification covers** (`reclassCoveredSeq`): the new `transcriptSeq` a
     reclassification sets (and checks every call against). `queuedSeq` is the root's `seq` when
     the transcript that queued it was processed (`otel_reclass_queue.otel_seq`, 0 without OTEL
     data yet). `queuedSeq` null (idle-root finalising, or a row an older server queued) →
     `stateSeq`, everything written so far. Else `max(transcriptSeq, queuedSeq)` (just
     `queuedSeq` when `transcriptSeq` is null), capped at `stateSeq`. So OTEL data that lands
     after the transcript commit and before the projection tick stays provisional, and a call
     once confirmed never turns provisional again.
3. **Event time** (`resolveOtelEventTime`, DD-8): the record's `event.timestamp` attribute if it
   parses as a date; else the record's `timeUnixNano` if it is a non-zero digit string
   (milliseconds = nanoseconds / 1 000 000, cut); else the line's `receivedAt`; else null.
4. **Call key** (`otelCallKey`, DD-9): the `request_id` when present. Otherwise `rec:` + the
   hex sha1 of the canonical JSON of `{ attributes, timeUnixNano }` of the record — object keys
   sorted at every level, no spaces, a missing value written as `null`. The same record sent
   twice (realtime, then in a chunk) gives the same key whatever the key order of the objects.
5. **5-minute bucket** (`bucketStart5m`): `floor(ms / 300000) * 300000`, in UTC.
6. **Interval** (`pickOtelInterval`, DD-18), `span = to - from`: `span <= 24 h` → `5m`. Above
   that the session scope gives `1h`; the repository (and team) scope gives `1h` up to
   `span <= 14 d` and `1d` above.
7. **Time zone** (`isValidOtelTimeZone`): valid when non-blank and `Intl.DateTimeFormat`
   accepts it as `timeZone`.
8. **Calls** (`extractOtelCalls`, DD-8): only `signal: "logs"` lines whose `record.body.stringValue`
   is `claude_code.api_request`; a record without an event time (rule 3) is skipped.
   - `requestId`, `querySource`, `model`, `agentId`: the attribute string (empty → null);
     `promptId` = `prompt.id`, else `prompt_id`.
   - `claudeCodeVersion` = resource `service.version`, trimmed, cut to 64, blank → null.
   - Tokens: `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`
     (→ `cacheWriteTokens`), as rounded numbers; missing → 0.
   - `costUsdMicros` = `cost_usd_micros` rounded, else `round(cost_usd * 1 000 000)`, else null.
   - Optional fields (task `2026-11-03-otel-cost-attribution`, Claude Code `2.1.300`+); an older
     Claude Code sends none of them, so all nine are `null` — never `0` or `''`:
     - `cacheWrite5mTokens` = `cache_creation_5m_tokens`, `cacheWrite1hTokens` =
       `cache_creation_1h_tokens` (`nullableTokenCountOf`: missing, empty or non-numeric → null,
       otherwise rounded). `cacheWriteTokens` stays the total and is not derived from them.
     - `effort` = `effort`, `speed` = `speed`, cut to 64; `skillName` = `skill.name`,
       `pluginName` = `plugin.name`, `agentName` = `agent.name`, `mcpServerName` =
       `mcp_server.name`, `mcpToolName` = `mcp_tool.name`, cut to 255 (`cappedStringAttrOf`:
       empty or non-string → null, otherwise sliced to the column width).
     - `requestStatus` = `request_status` (Claude Code 2.1.349+), cut to 64, null when absent.
       A broken try and its retry carry different request ids, so they are two calls.
   - One call per key (rule 4): a key repeated in the lines keeps the **last** occurrence.
9. **Spans** (`extractOtelSpans`, DD-10): only `signal: "spans"` lines.
   - Skipped and counted in `skipped`: no record, a missing or empty `traceId` / `spanId`,
     `traceId` longer than 64, `spanId` or `parentSpanId` longer than 32, or no start time.
   - `parentSpanId` empty or missing → null; `endTime` missing → null.
   - `name` as sent (cut to 255; an unknown name is kept); `requestId`, `agentId` from their
     attributes; `querySource` = `query_source_safe`, else `query_source`; `context` =
     `llm_request.context` cut to 32.
   - `attributes` = the flattened attribute map (`key → unwrapped value`), as is while its JSON
     is at most `OTEL_SPAN_ATTRIBUTES_MAX_BYTES` = 65536 bytes. Over that, values are dropped
     largest first (size of the value's JSON; ties in key order) until the rest plus
     `"_truncated": true, "_bytes": <original size>, "_dropped": [<dropped keys, in drop order>]`
     fits; the other attributes stay as they are (Claude Code `2.1.346`+ can put a long list of
     offered tool names on a span). When even every value dropped does not fit (the `_dropped`
     list itself is too long), the map is `{ "_truncated": true, "_bytes": <original size> }`.
10. **Query-source dictionary** (DD-21): the names the dictionary marks visible equal
    `TRANSCRIPT_QUERY_SOURCES`. `lookupQuerySource(name)`: a dictionary name → its description
    and `hidden`, `known: true`; `agent:<x>` → `"Sub-agent thread (<x>)"`, visible, known; any
    other name → `description: null`, `known: false`, `hidden` unless it is a transcript source.
11. **Account** (`extractOtelAccount`, DD-5): the plan, seat type, provider and custom base URL
    Claude Code (`2.1.317`+) reports, or `null` when no line carries any of them.
    - Lines read: `signal: "logs"` `claude_code.api_request` records and `signal: "spans"` lines;
      anything else is ignored.
    - Keys: `anthropic.plan` → `plan`, `anthropic.seat_type` → `seatType`, `anthropic.provider` →
      `provider` (non-empty string, cut to 64), `anthropic.custom_base_url` → `customBaseUrl`
      (rule 12). Per key, the record or span attribute first, then the line's `resource[key]`.
    - Time of a line: a span's `startTimeUnixNano`; a record's event time (rule 3). A line
      without a time is skipped.
    - Each field keeps the non-null value of the line with the greatest time; on a tie the later
      line wins (logs and spans alike). A line without a value for a field never clears it.
    - `eventAt` = the greatest time among the lines that carried any field.
    - The writer (`applyOtelLines`) then stores each non-null field when the stored value is null
      or `eventAt >= account_event_at`, and keeps `account_event_at = GREATEST(stored, eventAt)` —
      null never overwrites across batches either.
12. **Base URL** (`sanitizeOtelBaseUrl`, DD-6): non-string, blank or unparsable by `new URL`, or
    no host → null. Otherwise `protocol//host[:port]pathname` — userinfo, query and fragment are
    dropped, the port is kept, a lone `/` path is dropped — cut to 1024.
13. **Tags** (`extractOtelTags`, 2026-11-24 otel-session-tags FR-2 / FR-3): the user tags of the
    lines' `resource` maps, any `signal`; a line whose `resource` is not an object adds nothing.
    - A user tag is a resource attribute whose key does not start with a prefix of
      `OTEL_TAG_DENY_PREFIXES`: `artisyn.`, `service.`, `telemetry.`, `host.`, `os.`, `process.`,
      `anthropic.`, `wsl.`, `user.`, `session.`, `organization.`, `terminal.`, `deployment.`,
      `k8s.`, `cloud.`, `container.`, `device.`, `faas.`, `aws.`, `gcp.`, `azure.`. Dotted keys
      outside the list (`team.name`) are user tags; matching is by the whole prefix, dot included.
    - Keys and values: strings, finite numbers and booleans become text; NUL characters are
      removed; both are trimmed. An empty key or value, `null`, an object or an array is ignored.
      Keys (and prefixes) are case-sensitive.
    - Limits: a key longer than `OTEL_TAG_MAX_KEY` = 64 or a value longer than
      `OTEL_TAG_MAX_VALUE` = 256 drops the pair — never truncated.
    - Every distinct `(key, value)` is kept once, in first-seen order (line order, then the
      resource's key order): a key whose value changes keeps all its values. At most
      `OTEL_TAG_MAX_PAIRS` = 500 pairs; later ones are ignored.
    - The writer (`applyOtelLines`, under the `otel_session_state` lock) inserts the pairs not yet
      stored for the root with `source = 'otel'`, in that order, until the root holds 500 `otel`
      rows (first written wins across batches and channels); a deleted root gets nothing; tag
      writes do not bump `seq`. Sessions ingested before get their tags from the projection
      drain's light tag-only upgrade of v2 chunks (same extraction, `applyOtelTagsOnly`), not from
      a full re-projection.

## Edge cases

- In the tree beats the query source: OF-04; sub-agent by transcript or by prefix: OF-02, OF-03.
- Fallback without tree request ids: OF-05..OF-09; null query source: OF-08.
- AC-18 provisional: a transcript source stays visible, a utility source is hidden: OF-10, OF-11.
- Equality at rest: a transcript-source or agent call missing from a complete transcript is
  hidden: OF-12, OF-13.
- Broken try (`requestStatus` `failed` / `cancelled`) missing from a complete transcript: main
  OF-83, subagent OF-84, a utility source stays hidden OF-85, another status is not a broken try
  OF-86; extraction of the status and of a try / retry pair OF-87.
- Provisional boundary `firstSeq = transcriptSeq`: OF-15 vs OF-16; no transcript: OF-14.
- Reclassification cover (rule 2a): realtime data newer than the transcript OF-73; transcript
  before any OTEL data OF-74; no queued seq OF-75; never backwards OF-76; forwards to the queued
  seq only OF-77; capped at the state seq OF-78.
- Event time fallbacks: OF-17..OF-21 (unparsable attribute OF-21, zero nanos OF-19, nothing OF-20).
- Call key: request id OF-22; realtime vs chunk of the same record OF-23; different records OF-24.
- Bucket boundaries: OF-25..OF-27. Interval boundaries on both sides: OF-28..OF-33.
- Time zones: OF-34..OF-37 (blank OF-37).
- Calls: field extraction and filtering OF-38, duplicate key keeps the last OF-39, no time OF-40.
- Spans: full row OF-41, empty parent / open span / unknown name OF-42, every skip reason OF-43,
  oversized attributes: the only value dropped OF-44, the small ones kept OF-79, the largest
  first and only as many as needed OF-80, a size tie in key order OF-81, the bare marker when the
  `_dropped` list does not fit OF-82.
- Dictionary: OF-45..OF-49 (unknown name OF-48).
- Optional call fields (rule 8): the 5m/1h split and all seven attributes present OF-50; a
  reported `0` vs a non-numeric split, empty / non-string text and absent attributes OF-51;
  over-width values capped (and exactly 255 kept) OF-52; a pre-2.1.300 call with all nine fields
  `null` OF-53.
- Account (rule 11): record over resource and resource fallback OF-54; everything from the
  resource with a sanitised base URL OF-55; latest time wins over line order, tie → later line
  OF-56; a later line without a value keeps the earlier one OF-57; a span-sourced value dated by
  its start OF-58; no account keys → `null` OF-59.
- Base URL (rule 12): userinfo / query / fragment stripped OF-60, port kept and trailing `/`
  dropped OF-61, unparsable / blank / non-string → `null` OF-62..OF-64, over 1024 capped OF-65.
- Tags (rule 13): every deny-list prefix, `team.name` kept, a dot-less look-alike kept OF-66;
  several values of one key, repeats and odd resources OF-67; trimming, coercion and empty /
  non-scalar values OF-68; case-sensitive keys and prefixes OF-69; key 64 vs 65 and value 256 vs
  257 OF-70; 25 attributes plus a 300-char value → 25 pairs OF-71; 510 pairs → the first 500 OF-72.

## Examples

Rows (82): [`docs/algorithm-examples/otel-facts.json`](../../algorithm-examples/otel-facts.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- "Check the query source before the tree" (a utility source in the tree becomes hidden) -> OF-04.
- "Keep the fallback at rest" (`!treeHasRequestIds || provisional` dropped to `!treeHasRequestIds`
  only for provisional) -> OF-10, OF-11; (fallback applied always) -> OF-12, OF-13.
- "Ignore `requestStatus`" -> OF-83, OF-84; "any non-null status is a broken try" -> OF-86.
- "Provisional uses `>=`" -> OF-15.
- "Reclassification covers the state seq" (the old race) -> OF-73, OF-74; "a null queued seq
  covers nothing" -> OF-75; "the queued seq replaces transcriptSeq" -> OF-76; "no cap" -> OF-78.
- "Event time prefers the record time over the attribute" -> OF-17; "zero nanos accepted" -> OF-19.
- "Key hashes the raw JSON without sorting keys" -> OF-23.
- "Bucket rounds instead of floors" -> OF-25, OF-26.
- "Interval boundaries exclusive" (`<` instead of `<=`) -> OF-28, OF-30.
- "Duplicate key keeps the first occurrence" -> OF-39.
- "query_source wins over query_source_safe" -> OF-41.
- "Over the cap the whole map becomes the marker" -> OF-79, OF-80; "drop every value" -> OF-80;
  "drop the smallest first" -> OF-80; "a tie drops the last key" -> OF-81; "no fallback when the
  `_dropped` list is too long" -> OF-82.
- "Unknown query source is visible" -> OF-48.
- "A missing 5m/1h split reads as 0" -> OF-53; "a non-numeric split reads as 0" -> OF-51;
  "no width cap" -> OF-52.
- "Resource wins over the record attribute" -> OF-54; "the first line wins" -> OF-56; "a null
  clears a field" -> OF-57; "a span is dated by receivedAt" -> OF-58.
- "Base URL keeps the query or userinfo" -> OF-60; "keeps the lone `/`" -> OF-61; "no cap" ->
  OF-65.
- "Deny-list prefix without its dot" -> OF-66; "a key keeps only its last value" -> OF-67; "no
  trim" or "numbers ignored" -> OF-68; "case-insensitive prefixes" -> OF-69; "over-length values
  truncated" or "`<` instead of `<=`" -> OF-70, OF-71; "no pair cap" -> OF-72.

## Where the result is visible

The OTEL tabs: the structure of every call (stack "structure", the hidden-cost KPI, the
`calls=hidden|transcript` filter), the chart buckets and their interval, the session's call
list and trace waterfall, and the query-source table with its "new" chip
(`GET /api/v1/repositories/:repoId/otel/facts`, `GET /api/v1/repositories/:repoId/sessions/:sessionId/otel`,
`GET /api/v1/teams/:teamId/otel/facts`).
