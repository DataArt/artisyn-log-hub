---
type: "Algorithm"
title: "Usage activity buckets: the time axis of the Usage Ranking charts"
description: "Splits the selected period into at most 100 whole-hour buckets, puts each session tree into the bucket of its root's start, and adds the per-bucket counts up into the tool, MCP server and file category rows."
tags: [algorithm, analytics, usage-ranking, tools, mcp, file-categories]
generated: { by: "claude-code", at: "2026-12-28T14:00:00+04:00" }
reviewed: no
reviewer: none
---

# Usage activity buckets: the time axis of the Usage Ranking charts

## Purpose

Each row of the Usage Ranking tables (Tools, MCP servers, File categories) has a small bar chart of
its activity over the selected period. All rows of one answer share one time axis, so the server
sends the axis once (`activityBuckets`) and one array of counts per row (`activity`).

## Code

- Implementation: `server/src/logs/analytics/usage-activity-buckets.ts` (`activityAxis`,
  `activityBucketIndex`, `addActivity`), and `server/src/logs/analytics/tool-analytics.service.ts`
  (`buildToolAnalytics`, `buildFileCategories`).
- Callers: `ToolAnalyticsService.build`. The route `analytics/tools` asks for the activity; the
  route `reports/tool-analytics` does not and gets category totals only.
- Twins: none. The client draws the arrays and does not compute the axis.
- Test: `server/src/logs/analytics/usage-activity-buckets.algo.spec.ts`.

## Input and output

Four kinds of rows, by `input.kind`:

- `axis`: `{start, end}` (the requested period) → `{start, bucketMs, count}`.
- `index`: `{start, end, rootStart}` → the bucket index of the session tree.
- `tables`: `{count, calls: [side, tool, bucket, calls][]}` → the `activity` arrays by tool or
  server name. `side` is `main` (the root session itself) or `sub` (its sub-agents).
- `categories`: `{count, reads: [category, bucket, reads, chars][]}` → the File categories rows in
  their order.

## Rules

1. **Bucket length.** `bucketMs = max(1 h, ceil(window / 100 / 1 h) × 1 h)`, where
   `window = end − start`: whole hours, at least one, and never more than 100 buckets.
2. **Bucket count.** `count = max(1, ceil(window / bucketMs))`. The last bucket may be partial.
3. **Axis start.** The requested start as ISO 8601, not rounded to an hour or a day.
4. **Empty or inverted window** (`end ≤ start`): `window` counts as 0, so one 1 h bucket.
5. **Bucket of a tree.** `min(count − 1, floor((rootStart − start) / bucketMs))`. The session filter
   includes the end of the period, and the clamp keeps a session that starts exactly there in the last
   bucket. The sub-agents of a session count in the bucket of the root, whenever they ran.
6. **Tools.** `tools[].activity` = `mainAgent[].activity` + `subAgent[].activity` of the same tool,
   bucket by bucket. Every array has `count` numbers; a bucket without calls is 0.
7. **MCP servers.** A server's array is the sum of the arrays of its tools in `tools[]`.
8. **File categories.** `reads` and `chars` are the sums over all buckets, `activity` holds the reads.
   Ranked by `reads` descending, then by category name ascending.

## Worked examples

Rows: `docs/algorithm-examples/usage-activity-buckets.json`.

- 14 days = 336 h: `ceil(336 / 100)` = 4 h buckets, `336 / 4` = **84** of them.
- 101 h: `ceil(1.01)` = 2 h buckets, `ceil(50.5)` = **51**, the last one half long.
- A 6 h window has 6 buckets. A session that starts exactly at its end has `floor(6 / 1)` = 6,
  clamped to **5**.

## Edge cases

- The sum of a row's `activity` equals its `calls` (or `reads`), because the arrays and the totals are
  read over the same session tree.
- A session that matches the filter through more than one log row is placed once, at its earliest start.
- No sessions in scope: the axis is still computed, all tables are empty.
