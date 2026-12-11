---
type: "Research"
title: "Claude Code Default Effort Level per Model"
description: "Documented Claude Code default effort level per model id, with sources and check date, to fill the static per-model default table (FR-4)."
---

# Claude Code default effort level per model (checked 2026-12-11)

Sources:
- **[CC]** https://code.claude.com/docs/en/model-config — section "Adjust effort level" ("Models not listed here do not support effort").
- **[API]** https://platform.claude.com/docs/en/build-with-claude/effort

The table in code uses the **Claude Code** default (column 2) — that is what a session gets when nobody sets the level.

| Model id | Claude Code default | API default | Supported levels | Status |
|---|---|---|---|---|
| claude-fable-5-2 | medium | high | low…max | documented |
| claude-opus-5-5 | medium | medium | all five | documented |
| claude-sonnet-5-5 | medium | high | all five | documented |
| claude-haiku-5-5 | medium | medium | all five | documented |
| claude-opus-5 | high | high | all five | documented |
| claude-sonnet-5 | high | high | all five | documented |
| claude-opus-4-8 | high | high | all five | documented |
| claude-opus-4-7 | xhigh | high | all five | documented |
| claude-opus-4-6 | high | high | low, medium, high, max | documented |
| claude-sonnet-4-6 | high | high | low, medium, high, max | documented |
| claude-fable-5-1 | not supported in CC | high | API: all five | inferred from absence in [CC] |
| claude-fable-5 | not supported in CC | high | API: all five | inferred from absence in [CC] |
| claude-opus-4-5 | not supported in CC | high | API: low, medium, high | inferred from absence in [CC] |
| claude-haiku-4-5, claude-sonnet-4-5, claude-opus-4-1 and older | not supported | not supported | none | inferred |

Decision for the code table: rows marked "not supported in CC" carry "effort not supported" → no known default → no above/below mark (a call that still reports a level, e.g. the PoC's fable-5-1 calls at `high`, shows the raw level with "default unknown").

Precedence in Claude Code (highest first, for the "how to change" tooltip/docs): `CLAUDE_CODE_EFFORT_LEVEL` env (`auto`/`unset` = API default) → `/effort` or `/model` in session → `--effort` flag → settings (`modelSettings` per model, or top-level `effortLevel`: low/medium/high/xhigh; ignored in user settings for the 5.5 / Fable 5.2 generation) → model default. An unsupported level falls back to the highest supported below it; `maxEffortLevel` (managed) can cap it.

PoC observation (aggregate shape only): Opus 5.5 runs with nothing set came out `medium`, matching [CC].
