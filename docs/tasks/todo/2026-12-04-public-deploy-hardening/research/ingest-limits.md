---
type: "Research"
title: "Ingest limits — measured gzip ratio and FR-31 consumers"
description: "Measured inflate ratio of real NDJSON upload bodies (FR-8 ratio cap) and who reads /health/version (FR-31), done during plan-deep on 2026-12-04"
tags: ["security", "ingest", "gzip", "measurement"]
generated: { by: "claude-opus-5-5 (plan-deep)", at: "2026-12-04T18:00:00+01:00" }
---

# Ingest limits — measurements (2026-12-04)

Script: `measure-gzip-ratio.mjs` in this folder (`node measure-gzip-ratio.mjs <dir> [maxFiles]`).
It compresses each body with `zlib.gzipSync` at the default level, exactly as the hook does
(`upload-logs.js`, `append-upload.js`), and reports inflated / deflated.

## FR-8 — compression ratio

| Corpus | Bodies | Total | Largest | p50 | p99 | max |
|---|---|---|---|---|---|---|
| Local dev staging (`server/upload-queue/*.raw`, real hook deltas, ≥ 1 KB) | 30 628 | 662.2 MB | 0.44 MB | 9.59 | 12.27 | 36.63 |
| Full Claude Code transcripts (`~/.claude/projects/**/*.jsonl`, what pre-chunking hooks sent whole) | 2 930 | 2 852.9 MB | 31.84 MB | 3.84 | 5.17 | 6.42 |
| 4 MB slices of the transcripts | 142 | — | — | 1.80 | 5.67 | 6.36 |

Conclusions used by the plan:

- Highest real ratio seen: **36.63** (a small, repetitive delta). Large bodies stay under 6.5.
- Ratio cap **100** (2.7× headroom over the observed maximum), checked only once the inflated
  stream has passed **1 MiB**, so a tiny, highly repetitive body is never refused by ratio alone.
  A gzip bomb (deflate's ceiling is 1032:1) is therefore cut off as soon as its inflated output
  passes 1 MiB, long before the absolute size cap matters.
- The largest real transcript is 31.84 MB, so the existing default inflated limit (which accepts
  10 MB chunks and unchunked bodies) is kept as the default; the public value 64 MB still covers it.

## FR-8 — correction from the code research

The current hook may put a 16 MiB plain slice (`GZIP_MAX_SLICE_BYTES`) into one request whose wire
budget can shrink to 128 KiB (`GZIP_MIN_WIRE_BUDGET`) after 413 retries, so a legitimate request
can be 128:1 when the content compresses that well. Therefore the ratio cap (100) is enforced only
once the inflated output passes **16 MiB** — no current hook request ever goes past that point —
and the absolute inflated limit still bounds everything else.

## FR-10 — `type` and `sessionId` sent by released hooks

Script: `collect-hook-log-types.mjs` (current hook, frozen hooks 1.6.2 / 2.6.1 / 2.28.0 / 2.32.3 /
3.1.0 in `tests/fixtures/legacy-hooks/`, 26 hook revisions in git history), cross-checked by hand
against the `namespace` values handed to `uploadFileChunked` / `uploadFileMaybeCompressed`.

- `type` on `/api/v2/logs*` — the union is exactly **`artisyn`, `claude`, `claude-subagent`,
  `claude-otel`, `tool-calls`**. Other literals the scan found (`hook-status`, `otel-status`,
  `code-inventory`, `harness-snapshot[-ref]`, `okf-snapshot[-ref]`, `mcp-config`,
  `system-context`, `skill-definitions`, `agent-definitions`, `guardrail`) are line-level or
  hook-API body types, not the upload namespace.
- `type` column is `varchar(50)`; `sessionId` is `varchar(255)`. Anything longer already fails
  today with a 500 and an orphaned staged file.
- `sessionId`: Claude Code sends a UUID, but non-UUID ids exist in real data (local DB: 3 of 7
  sessions are short dash-separated alphanumeric ids). Pattern for the check: 1–255 characters from
  `[A-Za-z0-9._:@-]` — no path separators, whitespace or control characters.
- No real hook can trigger the new 400s, so the hook's "unknown 400 ⇒ stop gzipping" latch
  (`isEncodingRejection`, `V2_VALIDATION_MESSAGES`) is not a compatibility risk.

## FR-31 — who reads `/health/version` and `/static/build-info.json`

- No released hook or installer reads either (grep of `hook/`, `artisyn-hooks-installer`,
  `scripts/build-hooks-installer.js`, git history of `hook/`).
- Readers: the SPA `useBuildVersion` → `BuildLabel` (top nav, signed-in only), scenario
  `s-plat-01` (anonymous shape check), `s-auth-07` (anonymous path list), and the operator note in
  `release-template/INSTALL.md` ("returns the same two values without signing in").
- So anonymous callers can get 401 there with no compatibility cost to hooks; the operator doc and
  the two scenario steps change with it.
