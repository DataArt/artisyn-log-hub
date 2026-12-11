---
type: "Research"
title: "FR-9 Surface Inventory — Cost and By-Model Views"
description: "Every UI surface that shows cost or breaks usage down by model, with its server route, model attribution and session-count metrics, and the effort treatment each one gets."
---

# FR-9 surface inventory (2026-12-11)

Read from code (routes confirmed with `ce`). "Treatment" is the plan's decision per surface.

## Findings that shape the plan

- The Statistics tab ("tokens and cost by model and tool" is only its description) has no cost-by-model sum; its iterations drill-down has a per-call Model column.
- The Info tab and header show one model (first main-thread model, client-parsed); cost is the whole tree. No per-model split exists there today.
- Three "session model" rules exist: Executive Summary `session_stats.model`; session list / Spend `session_stats.main_model`; header / Info / Summary the first main-thread transcript model. FR-9 keeps each surface's rule (no unification in this task).
- `otel_cost_buckets.effort` already exists; Live buckets (`loadOtelLiveBuckets`), `OtelCallRow` and `OtelLiveCallRow` have no effort.
- Team page = Spend + OTEL only (team repos reuse repo views). Admin has no usage/cost surface (Model Pricing lists prices; effort does not change price).

## A. Surfaces with a per-model breakdown (model × effort required)

| # | Surface · client | Route → server | Model attribution | Session count | Treatment |
|---|---|---|---|---|---|
| 1 | Exec Summary "Share of sessions/cost by model" · `ExecutiveSummaryReport.tsx`, `ModelMixChart.tsx` | `GET :repoId/reports/executive-summary` → `buildModelMix` | root `session_stats.model` gets whole tree | yes | split each model by tree effort; sessions fan out per level + footnote |
| 2 | Exec Summary PDF · `pdf/ModelMixChartPdf.tsx` | same | same | yes | same as 1 |
| 3 | Exec Summary "Top 5 sessions" Model column | same, `buildTopSessions` | root model | no | dominant-level icon next to model |
| 4 | Spend slice=model + drill-down · `SliceTable.tsx`, `SpendSessionsModal.tsx` | `GET R\|T/spend`, `/spend/sessions?slice=model` → `spend.service.ts`, `loadSliceParts` | hook trees: root `main_model` main part, sub-agent own model, "Utility calls" row; OTEL trees per OTEL call | yes (already fan-out) | each model part split by its sessions' child rows / utility effort / `otel_calls.effort`; drill-down accepts the level |
| 5 | Budget report top slices · `BudgetReport.tsx` | `GET R/reports/budget` → `getBudgetReport` | same as 4 | yes | same as 4 |
| 6 | Live "Calls and cost by model" · `live-chart-data.ts` | `GET /api/v1/otel/live` → `loadOtelLiveBuckets` | per OTEL call | no | buckets gain effort; chart can split model × effort |
| 7 | Live "Top models" + Model KPI · `LiveDetailsPanel.tsx`, `LiveKpiTiles.tsx` | same, `loadOtelLiveTopModels` | per OTEL call | no | per-model level mix in the list |
| 8 | Live flow sankey · `LiveFlowSankey.tsx` | same, `loadOtelLiveFlows` | per OTEL call | no | model node keyed `model · effort` when split is on |
| 9 | Repo OTEL tab stack by Model (Effort exists) · `OtelCostChart.tsx` | `GET :repoId/otel/facts?stackBy=` → `loadRolledBuckets` | per OTEL call | no | add `stackBy=model_effort` |
| 10 | Repo OTEL cost flow · `OtelCostFlow.tsx` | same, `loadFlowRows` | per OTEL call | yes | model node split by effort when on; sessions non-additive footnote |
| 11 | Repo OTEL query-source "models" column, KPI "N models" | same | per OTEL call | per query source | not a usage breakdown — unchanged |
| 12 | Team OTEL tab · `TeamOtelTab.tsx`, `OtelPeopleTable.tsx` | `GET /teams/:teamId/otel/facts` | per OTEL call | yes | same as 9/10 |
| 13 | Session OTEL tab + calls list · `SessionOtelTab.tsx` | `GET …/sessions/:id/otel` | per OTEL call | no | `model_effort` stack; `effort` on `OtelCallRow`, level icon in calls list |
| 14 | Summary "Cache & models" (steps per model) · `SummaryExtendedDetails.tsx`, `computeModelUsage` | client transcript | main log only | no | per-model level mix (client-derived) |
| 15 | Statistics iterations drill-down · `SessionIterationsDrilldown.tsx` | client transcript | per call | no | level icon per call |

## B. Total / single-model surfaces (level icon or mix only)

Session list cards (`SessionItem`; no model shown today), session header strip (`SessionDetailHeader.tsx`, one model chip), Info tab "Tokens & Cost" (one model at main rate), Summary Executive band, call/agent tree, Gantt, Session Map, workflow agents, sub-agent detail, analytics timeline + reports (Session Timeline, Cost by User, Productivity, Cost by Branch, Branch Summary), Active Sessions, Cache Read Ratio, Exec Summary KPIs, Spend non-model slices, Budget Burn, budget notices, OTEL sessions table / plan mix, Live Share page.

Treatment: session list card, header, Agent Tree, Logs rows get the icon (FR-2); Info tab gets the server split tables (FR-3/5/9); analytics timeline gets group/filter by level (FR-6) — the reports built on the timeline route inherit the filter. All others unchanged (they show no model breakdown).
