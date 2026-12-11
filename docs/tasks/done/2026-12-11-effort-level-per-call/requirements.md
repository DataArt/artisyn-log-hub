---
type: "Task"
title: "Effort Level per Call: Show It and Attribute Cost by Level"
description: "Read the per-call effort level Claude Code records in every transcript line, show it in the session log, session info and analytics, and split cost by level, so users see which sessions and agents ran above the model default and what it cost."
---

# 2026-12-11: Effort Level per Call: Show It and Attribute Cost by Level

**Status:** done
**Archived:** 2026-12-12
**Priority:** medium
**Type:** feature
**Module(s):** server | client
**Owner:** denis.tsyplakov
**Created:** 2026-12-11
**Tracker:** GH-242 https://github.com/DataArt/artisyn-log-hub/issues/242

## Description

A user report: "the runner never sets effort for any phase, and no agent sets one in its
frontmatter. Opus 5.5 defaults to `medium`. The logs show the same agent running at different
levels: lead is `high` about 2/3 of the time and `medium` the rest." The owner sees the same
thing: sessions run at `high` without anyone changing the level. Log Hub should at least show the
level and account for it in cost.

PoC: [docs/pocs/2026-12-11-1533-per-turn-effort/](../../../pocs/2026-12-11-1533-per-turn-effort/README.md).
Its findings:

- Claude Code does **not** change the level per turn on its own; the level is fixed when a session
  (or a session after `/clear`) or a subagent starts. Why a session started at a given level is not
  recorded anywhere in the transcript.
- Every transcript assistant line carries the level: top-level `effort` (equal to the undocumented
  `perTurnEffort`; `madeBy` is always `"model"` and carries no information), and the
  `api-request` line has `params.output_config.effort`, the level actually sent. Older Claude Code
  versions (before 2.1.314) do not write the fields.
- OTEL already reports it (`claude_code.api_request` → `effort`); Log Hub stores it in
  `otel_calls.effort` and the OTEL tab can stack by it. Transcript-based views (session log,
  session list, session info, cost breakdown, Sessions analytics) do not read it.
- Subagents get their level from the parent: inherited session level when `Agent` has no
  `effort`, the parent model's `Agent(effort)` (including relative `lower` / `higher`), or a
  workflow script. That is why "the same agent" runs at different levels.
- The price per token does not depend on the level; the number of output tokens does (one hard
  prompt, Opus 5.5: `high` ≈ 1.26×, `xhigh` ≈ 1.66× the output tokens of `medium`).

Expected outcome: per-call effort is a first-class call attribute, read at transcript ingest the
same way `usage.speed` (fast mode) is, shown where calls and cost are shown, and usable for
grouping and filtering.

## Functional Requirements

- **FR-1 Ingest.** The server reads the effort level of each deduplicated assistant call from the
  transcript (top-level `effort`, falling back to `perTurnEffort`) and stores it with the call data
  it already derives per call / per session. A call without the field has no level ("not
  reported"), never a guessed one.
- **FR-2 Session log, session list, header and agent tree.** These compact views show the effort
  level as an icon only, never as text: a 5-bar level icon (low = 1 … max = 5, in the level's
  colour), an amber dot when above the model default, `⇣` after a subagent icon when the parent set
  the level, and faded icons for a session's other levels. The icon sits on each turn and subagent
  in the Logs tab, on each session-list card, right after the model name in the session header
  (one icon per model) and after the model name on each Agent Tree node (Charts tab). The level,
  model default, calls, source and how to change it appear as text only in the hover tooltip (and
  the Agent Tree detail modal). No level reported, and workflow / group nodes: no icon.

  ![Session list, session header and Logs tab with effort icons wireframe](wireframes/session-log-effort.svg)

  ![Agent Tree nodes, tooltip and detail modal with effort level wireframe](wireframes/agent-tree-effort.svg)
- **FR-3 Session info.** Session info shows the level mix of the session (calls, output tokens
  and cost per level), split into lead and subagents.
- **FR-4 Above the model default.** When a session's or a subagent's level is above the default of
  its model (per Claude Code's documented per-model defaults, e.g. `medium` for Opus 5.5), the UI
  marks it. The comparison is only against that documented model default, never against the
  user's or team's own usual level. For a subagent whose level came from the parent's `Agent(effort)` call, the UI says so
  (the `Agent` tool input is in the transcript).
- **FR-5 Cost by level.** The cost breakdown can split a session's cost by effort level. The cost
  formula does not change: the level is an attribution dimension, not a rate.

  ![Session Info tab: effort mix, cost by level, model × effort and advisor hint wireframe](wireframes/session-info-effort.svg)
- **FR-6 Analytics.** Sessions analytics can group and filter by effort level. The level filter
  keeps a session when the selected level is the one most of its output tokens ran at (the
  session's dominant level, over all its calls — lead and subagents), so each session matches
  exactly one level (or "not reported"). A matched session is shown whole: all its calls, at every
  level.

  ![Sessions analytics group by and filter by effort level wireframe](wireframes/analytics-effort.svg)
- **FR-7 Above-default hint.** The Log Hub UI (session Info tab, next to the cost-by-level table)
  shows a hint for a session
  running above its model default, computed on the server from the per-level split, with the
  measured output-token share of that level, and names the fix (`/effort`, `effortLevel`,
  `Agent(effort)`). Nothing is injected into the Claude Code session itself: no hook advisor
  advice and no startup-context recommendation.
- **FR-9 Model × effort everywhere models or cost are shown.** Every place that shows cost or
  breaks down / groups usage by model — the session Info tab (cost and model blocks), cost
  breakdown, reports, analytics, dashboards, session list, team and admin views — can also break
  it down by effort level within each model: a model at `high` is, in practice, a different
  price/quality point than the same model at `medium`. Reports and analytics that aggregate by
  model must stay correct when the level is added (no double counting, totals unchanged). The
  feature is shallow but wide: the plan starts from a full inventory of these surfaces (client
  views and the server endpoints behind them) and covers each one, not a sample. Known surfaces
  (the inventory may add more): the Executive Summary report and its PDF ("Share of cost by
  model", "Share of sessions by model"), the Spend tab `slice=model`, the live chart "Calls and
  cost by model", the session cost lens "tokens and cost by model and tool", the session Info tab,
  the session list, team and admin views, and the OTEL tab (already stacks by effort).
  Session-count metrics split by level ("Share of sessions by model", sessions per model, the Spend
  "Sessions" column) count a session once in every level it ran at; such columns are marked
  non-additive (a footnote says per-level counts do not sum to the total).

  ![Spend tab and Executive Summary split by model × effort wireframe](wireframes/spend-reports-model-effort.svg)
- **FR-8 Docs.** User docs (cost / session log / OTEL tab) explain what the level is, that Log Hub
  shows what Claude Code recorded but cannot tell why a session started at that level, and how to
  set it.

## Non-Functional Requirements

- Backward compatibility, no backfill: older transcripts and hooks keep working and nothing needs
  re-uploading; sessions without the field, including all sessions ingested before the upgrade,
  show "not reported" (so analytics by level for past periods is mostly "not reported"), and the
  level appears only for sessions ingested or re-ingested in the normal flow after the upgrade.
- List and analytics endpoints must not read transcripts at request time
  (`docs/knowledgebase/server-conventions.md`): the level is extracted at ingest.
- Unknown level values (future Claude Code levels such as `max` or new names) are shown as-is, not
  dropped (show, don't limit).

## Acceptance Criteria

- [ ] FR-1: a session ingested from a transcript with `effort` fields stores the level per call;
      one without the fields stores none and shows "not reported".
- [ ] FR-2: the session log of a session whose lead runs at `high` and a subagent at `low` shows
      the `high` icon with the above-default dot on the lead's turns and the `low` icon on the
      subagent, with no level text in the log rows, and hovering an icon shows the level, model
      default and source; the session list card and the session header show the `high` icon with
      the dot (and a faded `low` icon), and the Agent Tree shows the `high` icon on the lead node
      and the `low` icon on the subagent node, whose tooltip names the level source; none of these
      views shows the level as text outside the tooltip.
- [ ] FR-3: session info lists calls, output tokens and cost per level, split into lead and
      subagents, and the per-level costs sum to the session total shown today (main + subagent +
      utility cost).
- [ ] FR-4: a lead at `high` on Opus 5.5 is marked as above the model default; a subagent launched
      with `Agent(effort: "low")` is marked as set by the parent.
- [ ] FR-5: the cost breakdown shows the split by level and the total equals the existing session
      cost.
- [ ] FR-6: Sessions analytics groups and filters by effort level, with a "not reported" bucket;
      a session whose lead ran at `high` with most tokens and subagents at `low` matches the
      `high` filter and not the `low` one; a session whose cache-read tokens are mostly at `high`
      but whose output tokens are mostly at `medium` matches `medium`.
- [ ] FR-7: a session above its model default gets a hint on its Info tab in the Log Hub UI
      that names the fix; the hook's turn-end advice and the startup-context recommendations are
      unchanged.
- [ ] FR-9: every by-model breakdown (reports, analytics) can split each model by effort level,
      with a "not reported" bucket, and the per-level rows sum to the existing per-model totals.
- [ ] FR-9: each surface named in FR-9 (session list, team view, admin view, live chart "Calls and
      cost by model", session cost lens, Executive Summary page and PDF, Spend `slice=model`,
      session Info tab, cost breakdown) shows the model × effort split with a "not reported"
      bucket.
- [ ] FR-9: for a session with an Opus lead and Haiku subagents, the per-(model, level) costs sum
      to the existing per-model costs.
- [ ] FR-9: a session with lead `high` and subagents `low` is counted under both levels in "Share
      of sessions by model" and the Spend "Sessions" column, and the non-additive footnote is shown.
- [ ] FR-4: a lead that changes level after `/clear` is marked per segment; an unknown level or a
      model with no known default shows the raw level and no above/below mark.
- [ ] FR-7: the advisor hint shows the output tokens and cost of the above-default calls and their
      share of the session, and the numbers match the FR-3 per-level table.
- [ ] FR-8: the user docs describe the level, its sources and the "not reported" case.

## Open Questions

None.

## Common sense considerations

- Scope: every surface listed in FR-9 is in this task; no first-cut / follow-up split.
- Per-model default level: a static table in code from Claude Code's documented defaults; the plan
  fills it (one row per model id, the documented default or "effort not supported", source URL and
  check date in a code comment); a model not in the table has no known default; adding a model is
  one row.
- Dominant level (FR-6, session-list icon): the level with the largest sum of output tokens
  (`outputTokens + outputTokensFast`) over all calls, lead and subagents; calls with no level count
  toward "not reported", which can be the dominant level; on a tie the higher level wins (unknown
  values after `max`, "not reported" last); computed in the recompute pass from the child table.
- Session-list icon: the dominant level, with faded icons for the session's other levels, so the
  icon matches the analytics filter.
- Level order for "above the default": `low` < `medium` < `high` < `xhigh` < `max`.
- Unknown level, model without a known default, or no level reported: show the raw value (or "not
  reported") with no above/below mark and a neutral "default unknown" note; never guess a direction.
- "Above the default" unit: a stream — the lead between `/clear`s and each subagent; a stream is
  marked when any of its calls ran above its model's default; the session is marked when any stream is.
- Per-call key: `message.id`, as for `session_call_tokens`. The extractor's per-message map keeps
  `effort ?? perTurnEffort` next to `usage` (last line per message); the level is written as
  run-length segments in `session_call_tokens.calls` in call order (missing = not reported), which
  the cost split reads; nullable `session_request_ids.effort` is written only for calls with a
  request id, for OTEL joins.
- Web search: a per-call `webSearchRequests` array is added to `session_call_tokens.calls`, written
  with the other per-call arrays; rows without it put web search cost into "not reported".
- Cost split: computed in the same `recomputeSessionCosts()` pass by reusing
  `computeCostBreakdown`'s per-call path (returning per-call totals), not a second copy of the tier
  and fast-mode math; web search, fast surcharge and tier delta go to the level of the call that
  caused them; any remainder goes to "not reported", so each session row's levels sum exactly to its
  `session_costs.cost`. On the aggregate path (`calls` is NULL or no effort segments) the whole
  cost is one "not reported" row.
- Split storage: a child table keyed by (session, model, effort) with calls, input / output /
  cache-read / cache-write tokens and cost, written in the recompute pass and invalidated with
  `session_costs`; surfaces that use the session's main model sum over models, surfaces that
  attribute per call read the row for that model. A session with no rows reads as one "not
  reported" bucket, so the migration triggers no recompute.
- Read path: list, analytics, report and Spend endpoints read the split only from the child table
  (plus `session_costs` / `session_stats`), never `session_request_ids` or `session_call_tokens` at
  request time.
- Session total: per-level costs sum to the total each surface shows today
  (`resolveSessionTotalCost`: main + subagent + utility). Subagent rows add up through the existing
  tree CTE; utility cost is split at read time in `utilityCostsCte` by joining `otel_calls` on the
  root session id and `call_key` (or request id) for `effort`, with no match going to "not
  reported". When the transcript and OTEL both report a level, the transcript wins.
- No derived-data version bump (`SESSION_LIST_FLAGS_VERSION`, `OTEL_PROJECTION_VERSION`,
  `INGEST_VERSION`, `TOOL_USAGE_EXTRACTOR_VERSION`, `WORKFLOWS_VERSION`); the migration only adds
  the nullable column and the child table, so the first start after the upgrade reworks no data.
- Model attribution: each surface keeps the model attribution it uses today (per call or session
  main model); the level split happens inside that model row, so per-model totals do not change.
- API: the split is an optional, additive query parameter with a nullable `effort` on response rows
  (null = not reported); old clients see unchanged responses; names are fixed in the plan, and each
  changed route gets its contract-registry row.
- Budgets show the level split but cannot be scoped by level (not requested).
- Analytics grouped by level split additive metrics (calls, tokens, cost) per call, so the level
  buckets add up to the ungrouped total.
- Above-default hint (FR-7) shows only this session's measured numbers (output tokens and cost above the
  default, as a share of the session); no "cost at default" estimate from the PoC ratios.
- Session log and session info derive per-turn / per-subagent icons and source labels on the client
  (`log-parser.ts`, `session-info-derive.ts`, same `effort` → `perTurnEffort` fallback as the
  server extractor); the per-level calls, output tokens and cost on the Info tab and in the cost
  breakdown come from the server's stored split, so they include OTEL-only utility calls and match
  the session total.
- Subagent level source (FR-4): the parent's `Agent` tool input `effort` (absolute or
  `lower` / `higher`) linked through `toolUseResult.agentId`; three UI states — "set by parent
  Agent(effort)", "inherited from session", "unknown spawner" (e.g. a workflow script).
- No hook change: the level is already in uploaded transcripts and in OTEL.

## Notes

<!-- Append timestamped notes here as work progresses -->
