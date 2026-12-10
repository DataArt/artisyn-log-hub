---
type: "Research"
title: "WAF probe — how a content-inspecting WAF treats hook requests"
description: "Empirical probe of a Log Hub test install behind a WAF: which hook requests it blocks, what its block looks like, and what that changes in the plan."
---

# WAF probe

A probe sent hook-shaped requests, paced at 1 per second, to a test install with a
request-inspecting WAF in front of it. It covered realtime batches, OTEL chunk uploads, chunked uploads and transcript
uploads, plain and gzip, from 4 KB to 5 MB, with and without typical WAF trigger content. The raw
evidence stays outside the repo; no install data is recorded here.

## Findings

| Case | Answer |
|---|---|
| Any size, plain or gzip, harmless content (realtime up to 768 KB, chunks up to 5 MB) | Log Hub 2xx |
| Shell commands, path traversal, Windows paths, PowerShell, base64 | Log Hub 2xx, both encodings |
| SQL injection (`1=1 OR '1'='1'`, `UNION SELECT`), `<script>`, `${jndi:` in the first ~8 KB, **plain** | **intermediary 403** |
| The same content, **gzip** | Log Hub 2xx |
| The same content after the first ~8 KB, plain | Log Hub 2xx |
| Invalid or missing key / unknown route / malformed body | Log Hub JSON 401 / 404 / 400 with numeric `statusCode` |

- The WAF block is `403`, `text/html`, an HTML "403 Forbidden" page that is not JSON.
- The WAF never used 401, 404, 413, 429 or 5xx, and never blocked a gzip request.
- Every Log Hub error seen was JSON with a numeric `statusCode`; 2xx bodies do not carry it.

## What this changes

1. **The "who answered" rule holds.** A Log Hub error is a non-2xx JSON body with a numeric `statusCode`; the WAF page can never match it.
2. **The recovery must go both ways.** An encoding-dependent intermediary block can hit either encoding:
   - This WAF blocks plain and passes gzip.
   - An earlier field report saw the reverse: some gzipped bodies got a 403.

   So on an intermediary answer the hook resends the same body once in the **other** encoding. A body is blocked only when both encodings were refused.
3. **Small realtime batches are the exposed ones.** Batches up to 8 KB are sent plain and lie entirely inside the inspected window. Before this change, a batch whose lines carry SQL-like or `<script>` text is lost to such a WAF.
4. **Retrying a blocked chunk unchanged never helps.** A chunk blocked in one encoding is retried in the other encoding at once, so a chunk is "blocked" only after both failed. Backoff retries keep trying both encodings.
5. **The upload-side `gzipUnsupported` latch is a trap with this WAF.** Once it is set, the rest of the run sends plain. The fix in point 4 covers it: a plain intermediary 403 falls back to gzip for that body.
