---
type: "PoC"
title: "Usage Ranking: timing of the new activity and file-category queries"
description: "Measures the two new SQL queries of the Usage Ranking task on a real installation, next to the existing loadToolGroups query, to decide whether any denormalisation is needed."
---

# Usage Ranking query timing

Task: [Usage Ranking view and a tree view selector in Analytics](../../tasks/todo/2026-06-14-top-used-analytics-table/requirements.md)
(plan: [impl-plan.md](../../tasks/todo/2026-06-14-top-used-analytics-table/impl-plan.md)).

## Question

Are the two new queries of `GET …/analytics/tools` — per-bucket tool activity and per-bucket file
categories over the session tree, with `(root id, bucket)` pairs passed as array literals — fast
enough on real data, or does the feature need a denormalised table / precomputed buckets?

## How to run

From this folder, against any Log Hub database reachable over ssh (statements run inside
`BEGIN READ ONLY … ROLLBACK`; nothing is written):

```sh
node query-timing.js --ssh <user@host> --repo <repoId> --days 90 --runs 5 --out <repo>/tmp/poc-usage-ranking-timing
node query-timing.js --ssh <user@host> --repo <repoId> --days all --runs 5 --out <repo>/tmp/poc-usage-ranking-timing
# where the existing query spends its time:
node query-timing.js --ssh <user@host> --repo <repoId> --days 90 --runs 3 --split yes
```

Optional `--container` / `--db` default to the release kit's names. Each query runs as
`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`; the script reports the median of planning + execution
time, the output row count and any sequential scans. Raw plans go to `--out` (keep it under the
gitignored `tmp/` — they carry real ids).

The queries reproduce the plan: Phase A as in `loadScopedRootSessions` (no team / branch / tag
filters), the bucket index computed in JS from each root's start (clamped to `count − 1`), then

- **toolActivity** — `descendant_sessions ⋈ unnest(ids, buckets) ⋈ session_tool_stats`,
  `GROUP BY is_main, tool_name, bucket`;
- **fileCategories** — the same tree `⋈ session_file_stats` with the personal (`user_id`) or team
  (`team_id`) scope filter, `GROUP BY category_name, bucket`;
- **loadToolGroups** — the existing query, copied verbatim, as the reference.

## Result

Run on 2026-12-28 against the largest repository of a real installation (a few hundred root
sessions, roughly 8× as many sessions in the trees, PostgreSQL 18), windows 90 days and all time,
medians of 5 runs:

| Query | Median | Output rows |
|---|---|---|
| Phase A (existing) | ~7 ms | one per root |
| loadToolGroups (existing) | **~1 060 ms** | one per (side, tool) |
| toolActivity (new) | ~16 ms | ≤ buckets × tools (about a thousand at 90 d) |
| fileCategories, personal (new) | ~10 ms | ≤ buckets × categories |
| fileCategories, team (new) | ~10 ms | ≤ buckets × categories |

- **No denormalisation is needed.** The two new queries together add ~25 ms, about 2–3 % of the
  route's current time — far inside the 20 % perf gate. Their cost grows with the number of
  sessions in the trees (hash joins over `session_tool_stats` / `session_file_stats`); output is
  bounded by the bucket count (≤ 100), not by the number of sessions. The window size does not
  change the time (90 d and all time measured the same).
- The array-literal `(root id, bucket)` pairs work as planned: `unnest` is hashed once, and the
  SQL text grows by a few KB only.
- Sequential scans in the plans are on `sessions` (the recursive step hashes the whole table,
  same as every existing tree query) and on the small stats tables; at this size they are cheaper
  than index lookups, and the existing indexes (`sessions_parent_session_id_idx`,
  `idx_session_tool_stats_session_id`, `idx_session_file_stats_session_id`) are there for larger
  data.
- **Side finding (pre-existing, outside this task):** the existing `loadToolGroups` takes ~1 s,
  and the split run shows why: the plain sums take ~14 ms, the jsonb histogram unfold ~470 ms
  and the `duration_by_source` unfold ~450 ms. The perf baseline of `repos:analytics-tools` will be
  dominated by that, not by the new queries. Speeding it up is a separate task.
