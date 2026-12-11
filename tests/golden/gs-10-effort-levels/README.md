# GS-10 effort levels

A standalone fixture (`upload.json` → `"standalone": true`): it is **not** part of REPO-GOLD, so a
scenario uploads it into a repository of its own and the REPO-GOLD totals do not include it.
W2 Friday 10:00:00–10:06:10 on `main`, Claude Code 2.1.332, whose assistant lines carry the
per-call level in the top-level `effort` / `perTurnEffort` fields.

| Node | Model | Calls → level | in / out / cacheRead / cw5m | Cost |
|---|---|---|---|---|
| root (lead) | opus-5-5 | 4 × `high`, `/clear`, 1 × `medium`, 1 × none, 1 × `turbo` | 2300 / 1750 / 13800 / 5400 (+ fast 400 / 500, 2 web searches) | 0.10556 |
| A (`Agent(effort: "low")`) | haiku-5-5 | 2 × `low` | 2500 / 500 / 1000 / 1000 | 0.000635 |
| W (workflow `ReconcileWorkflow`) | haiku-5-5 | 1 × `medium` | 1500 / 250 / 0 / 0 | 0.000275 |
| tree | | | 6300 / 2500 / 14800 / 6400 | **0.10647** |

- Lead call R1 is streamed over two lines with one `message.id` (one call, counted once).
- R3 runs in fast mode with 2 web searches; both go to its level `high`.
- R6 carries no level fields → not reported (`''`, `null` in the run-length list).
- R7 carries only `perTurnEffort: "turbo"` → the fallback field, an unknown level kept as-is.
- Per level (tree): `high` 4 calls / 1100 out / $0.07312; `medium` 2 / 650 / $0.025275;
  `low` 2 / 500 / $0.000635; `turbo` 1 / 100 / $0.00304; not reported 1 / 150 / $0.0044 —
  sums to the tree cost. Dominant level (most output tokens): `high`.
- Above default: the lead's first stream (Opus 5.5 default `medium`, ran at `high`) —
  1100 output tokens (44 %), $0.07312 (68.68 % of the cost). The `medium` stream after `/clear`,
  the `low` sub-agent and the `medium` workflow agent are at or below their default; `turbo` and
  not reported cannot be compared.
- Sub-agent level sources: A was set by the parent (`Agent(effort: "low")`); W was spawned by a
  workflow script (no `Agent` call, unknown spawner).
- Work time: P1 110 s + P2 10 s + P3 10 s + P4 10 s = **140 s**. No edits, no commits.

Rates: the migrated list prices (`check-arithmetic.mjs` `RATES`). The numbers here are
documentation; the contract is `expected.json`, re-derived by `node tests/golden/check-arithmetic.mjs`.
