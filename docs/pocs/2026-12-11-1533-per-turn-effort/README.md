---
type: "PoC"
title: "Effort Level per Call: Where It Varies and What It Costs"
description: "Checks, from Claude Code transcripts and controlled claude -p runs, whether Claude Code changes the effort level on its own, where the per-call effort is recorded, how it varies between sessions and agents, and how tokens and cost change with the level."
---

# PoC: effort level per call (where it varies, what it costs)

**Task:** [2026-12-11-effort-level-per-call](../../tasks/todo/2026-12-11-effort-level-per-call/requirements.md). A user report: "the runner never sets effort, no agent sets one in its
frontmatter, Opus 5.5 defaults to `medium`, yet the logs show the same agent at `high` about 2/3
of the time and `medium` the rest". The owner sees the same thing: sessions run at `high`
without anyone changing the level.

## Questions

1. Does Claude Code change the effort level by itself (per turn, by prompt difficulty) when the user
   sets nothing?
2. Where is the effort of each call recorded, and can Log Hub read it from the transcript (not only
   from OTEL)?
3. Where does the variation in real logs come from: lead vs subagents, within a session or between
   sessions?
4. What does a level cost: the price per token stays the same, so how many more output tokens and
   dollars does the same task take at `low` / `medium` / `high` / `xhigh`?

## How to run

From this folder (Node 26, no dependencies):

```sh
# 1. Survey real transcripts (default root: <home>/.claude/projects); read-only, ~15 s for 3.5k files
node scan.js --since 2026-11-01 --json out/report.json

# 2. Controlled runs on the default effort (spends ~1.5 USD of real Claude credits)
node run-experiments.js --set default
node report-experiments.js --set default

# 3. The same hard prompt at --effort low / medium / high / xhigh, 3 runs each (~3 USD)
node run-experiments.js --set levels
node report-experiments.js --set levels
```

`rates.json` holds the list prices (USD / MTok) used by `scan.js`; the formula is the aggregate
path of `packages/pricing` `computeCostBreakdown`. `run-experiments.js` works in a new empty folder
under the OS temp dir and never deletes anything; `out/` is gitignored (it holds session ids).

## Result

### 1. Claude Code does not change the level by itself

Controlled `claude -p` runs on Claude Code 2.1.332, Opus 5.5, no `--effort`, no `effortLevel`, no
`CLAUDE_CODE_EFFORT_LEVEL`:

| Run | What | Level sent (`api-request` → `output_config.effort`) and recorded |
|---|---|---|
| A1 → A2 → A3 (one session, resumed) | trivial → hard proof → trivial | `medium`, `medium`, `medium` (output 4 / 2050 / 4 tokens) |
| B1 | the hard proof as the first prompt | `medium` |
| C1 | lead launches 2 `general-purpose` subagents without `effort` | lead and both subagents `medium` |
| D1 | lead launches a subagent with `Agent(effort: "low")` | lead `medium`, subagent `low` |

The level does not follow prompt difficulty. Adaptive thinking spends more tokens on a hard prompt
*within* the same level (4 vs 2050 output tokens), but the level itself stays the default.

### 2. Every call records its level in the transcript

Every assistant line (100 % of 62.5k calls since 2026-11-01) carries three undocumented top-level
fields next to `message`:

```json
{ "type": "assistant", "effort": "high", "perTurnEffort": "high", "madeBy": "model", ... }
```

- `effort` always equals `perTurnEffort` (0 differences in 62.5k calls);
- `madeBy` is `"model"` on newer Claude Code versions and absent on older ones; it never took
  another value, so it says nothing about who chose the level;
- the matching `api-request` line has `params.output_config.effort`, the level actually sent;
- subagent `*.meta.json` has `launchedWithDefaults`, `modelNotNamed`, `pickedEffortModel`.

OTEL already reports the same level (`claude_code.api_request` → `effort`, documented), and Log
Hub already stores it in `otel_calls.effort` and stacks the OTEL tab by it. Transcript-based views
(session log, session list, cost breakdown) do not read it yet.

### 3. Where the variation comes from

Survey of 3,483 local transcript files (2026-11-01 .. 2026-12-11, 62.5k calls):

- **Within a turn the level never changes** (0 of 7,122 turns), and within one stream (the lead
  of a session, or one subagent) it changes in only 3 of 3,306 streams, always at a new user
  prompt with no command in the transcript.
- **Between sessions it does change**: in the owner's interactive sessions in one repo, every
  session up to 2026-12-09 started at `medium`; since 2026-12-10, 12 of 36 start at `high` from
  their first call, on the same Claude Code version (2.1.332), with no `/effort` or `/model` in
  the transcript, no `effortLevel` / `modelSettings` in settings and no `CLAUDE_CODE_EFFORT_LEVEL`.
  The status line of such a session shows `● high · /effort`. The level is fixed when the
  session (or the session after `/clear`) starts, and the transcript does not record why;
  a Claude Code account-side default or feature flag is a plausible but unconfirmed cause. This is what the user report sees as "lead is `high` 2/3 of
  the time".
- **Subagents get their level from the parent**, not from their definition:

  | Who set the subagent's level | Streams |
  |---|---|
  | workflow script / other spawner (no `Agent` call) | 1,845 (`medium` 1,646, `low` 136, `high` 63) |
  | `Agent` without `effort` → inherits the session level | 879 (`medium` 833, `high` 27, `xhigh` 19) |
  | the parent **model** passed `Agent(effort)` | 75 (`low` 37, relative `lower` 37, `higher` 1) |

  The `Agent` tool accepts relative values (`lower`, `higher`), so the same agent type runs at
  different levels depending on the parent session's level. That is the "same agent at different
  levels" of the report.

### 4. What a level costs

The price per token does not depend on the level; the number of output (thinking + text) tokens
does. Real data mixes task types, so the controlled run is the reference:

Same hard prompt (magic-square proof), Opus 5.5, fresh session per run, `--effort <level>`,
3 runs per level (cost = Claude Code's own `total_cost_usd`; run 1 of each level pays the cold
prompt-cache write, so the warm runs 2–3 are the fairer comparison):

| Level | Mean output tokens | × medium | Output cost (at $20/MTok) | Warm-run cost (runs 2–3) | × medium |
|---|---|---|---|---|---|
| `low` | 1,729 | 0.82 | $0.035 | $0.041 | 0.87 |
| `medium` (default) | 2,113 | 1.00 | $0.042 | $0.047 | 1.00 |
| `high` | 2,655 | 1.26 | $0.053 | $0.063 | 1.34 |
| `xhigh` | 3,498 | 1.66 | $0.070 | $0.073 | 1.55 |

The recorded level matched the requested one in every run. One prompt and three runs is a small
sample: the ratios show the direction and order of magnitude, not a constant to bake into
the product. On a one-turn task `high` costs about a third more than `medium`, and `xhigh` about
1.5–1.7×. Long agentic turns were not measured; there thinking happens on every tool step, so
the gap is expected to be larger.

Real data, Opus 5.5, mean output tokens per call: `low` 447, `medium` 767, `high` 801,
`xhigh` 2,933 (confounded by task type).

### Conclusion for Log Hub

- The level is a per-call fact that is **already in every transcript line** (`effort`) and in OTEL;
  nothing has to be inferred. Log Hub should read it at ingest like `usage.speed` (fast mode) and
  show it: a level badge per turn / call in the session log, the level mix in session info,
  "by effort" in the cost breakdown and in the Sessions analytics group-by, and the lead vs
  subagent split.
- Cost needs **no new formula**: rates do not change with the level. "Accounting for effort in the
  price" means attributing cost to levels (cost by level, cost per turn at each level), plus an
  advisor hint when a session runs above the model default without a reason.
- Log Hub cannot tell *why* a session ran at a level (the transcript has no source field); it can
  show that the session level differs from the model default (`medium` for Opus 5.5) and that a
  subagent's level came from `Agent(effort)` (the `Agent` tool input is in the transcript).
