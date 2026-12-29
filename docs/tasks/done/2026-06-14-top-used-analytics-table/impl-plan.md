# Implementation plan — Usage Ranking view and a tree view selector in Analytics

## TL;DR

- **External surface:** additive optional fields on `GET …/analytics/tools` (`fileCategories`,
  per-row `activity`, `activityBuckets`) and `fileCategories` on `GET …/reports/tool-analytics`;
  new optional client URL param `am`; public `API_INFO.version` `1.0` → `1.1`; the report PDF gains a
  File categories section. No DB change, no
  removed or renamed field, ids `tools` / `tool-analytics` unchanged.
- **Server:** extends the existing `ToolAnalyticsService` with two lean SQL queries (tool activity,
  file categories) over `descendant_sessions`; `loadToolGroups` untouched; no new service, table or
  migration. `build(…, { activity })` keeps bucketing off for the report.
- **Root start time comes from Phase A, not SQL:** `sessions` has no `start_time` (the requirements'
  wording). The service computes each root's bucket index in TS from `ScopedRootSession.startTime`
  and passes `(root id, bucket)` pairs as array literals (existing `sessionIdsArray` pattern).
  Rejected: joining `logs` per root (can duplicate rows) and grouping by root in SQL (result grows
  with roots, not buckets).
- **Bucket edge rules added:** index clamped to `count − 1` (Phase A's end is inclusive) and
  `count = max(1, …)` for an empty / inverted window instead of a new 400 (would break callers).
  Pinned by a new algorithm doc + rows.
- **Popup filter = a new small pure algorithm** (own doc + rows), reusing `nav-filter-match`'s word
  rules via an exported `fieldMatches`. Rejected: changing `nav-filter-match` rule 7 ("containers
  never match"), which the All views map relies on.
- **Client:** one new selector popup on the existing `@/ui/popover`; no new dependency.
- **Perf:** new `repos:analytics-tools` perf scenario (90 d; its `-heavy` twin comes for free),
  baseline captured before the service changes. **No denormalisation:** a PoC on real data
  ([docs/pocs/2026-12-28-1320-usage-ranking-query-timing](../../../pocs/2026-12-28-1320-usage-ranking-query-timing/README.md))
  measured the two new queries at ~16 ms + ~10 ms next to ~1 060 ms of the existing
  `loadToolGroups`, i.e. +2–3 %. Rejected: a precomputed per-bucket table (cost far above the gain).

## Reference

[requirements.md](requirements.md) · plan-time checks: [research/design-decisions.md](research/design-decisions.md)

## Architecture decisions

- Server bucketing follows the requirements' formula; the pure helpers live next to
  `ToolAnalyticsService` and are what the new algorithm doc points at.
- The file-category query copies the scope filter of the timeline route
  (`teamId !== undefined ? team_id = T : user_id = caller`) and the tree join of
  `TurnEndCostAdvisorService.loadFileUsage`, but over all depths.
- `mcpServers[].activity` is the element-wise sum of its tool rows' arrays inside
  `rollupMcpServers`; `tools[].activity` = `mainAgent` + `subAgent` arrays for the same tool.
- The report route reuses `build(repoIds, scope, { activity: false })`; `emptyResponse()` returns
  `fileCategories: []` and, when activity is on, the computed `activityBuckets` with empty rows.
- `TOOL_ANALYTICS_EXAMPLE` stays one shared example showing all new fields; JSDoc of `activity` /
  `activityBuckets` says they are absent from the report route.
- Client `ToolAnalyticsResponse` twin in `client/src/models/repositories.ts` mirrors the new fields as
  optional; the view treats a missing field as "no data" (no Activity bars, empty File categories).
- `MicroBarChart` follows `LiveSparkline`'s pattern (pure bar function, own-peak scaling, rects only
  for non-zero values, `crispEdges`, minimum visible bar height), bar width = 200 px / `count`;
  bar hover uses `HoverPopover` (ui-principles: tooltips never leave the viewport). The Activity
  column is not sortable.
- Size reuses the existing `formatTokens` from `@/lib/format` (`1.9M`, `412.0K`) in both the view
  and the report row builder; no new formatter (the wireframe's `412 K` spacing is illustrative).
- File-category metric labels from `buildFilesMetrics` stay as they are (the wireframe's
  "Reads: source" is illustrative; the requirements do not ask for a relabel).
- Legacy e2e specs that drive the removed comboboxes get locator / label edits only.

**Internal contracts between chunks**

- `ToolAnalyticsService.build(repoIds: number[], scope: AnalyticsScope, opts: { activity: boolean }): Promise<ToolAnalyticsResponse>`.
- `VIEW_OPTIONS` entry: `{ value, label, description, synonyms, group: AnalyticsViewGroup, explain: ViewExplain }`,
  `AnalyticsViewGroup = 'time-money' | 'code-changes' | 'tools-mcp-vision' | 'activity'`,
  `ViewExplain = { shows: string; questions: string[]; howToRead: string }`. Metric definitions
  (`FilesMetricDef`, vision, productivity, change-surface) get the same required `explain` field;
  per-category file metrics build it from the category name.
- One default metric per view with metrics: `DEFAULT_METRIC: Record<view, string>` (Files & Tools
  = `linesChanged`), used by URL parsing, `RepositoryAnalytics` and `FilesBarChart`.
- `toolbarControlsFor(view, ctx): ToolbarControl[]` — a pure function holding the predicates that
  `AnalyticsControls` already uses to show / hide each control (`'time-window' | 'group-by' |
  'branches' | 'users' | 'tags' | 'effort' | 'layout'`); the toolbar and the explanation pane both
  read it.
- `AnalyticsState.metric?: string` — the `am` value for the current view; `analyticsFromParams` /
  `applyAnalyticsToParams` read and write it per External surface.
- Popup filter: `filterViewTree(tree, query) → { visible: Set<id>, expanded: Set<id>, firstMatch: id | null }`
  over nodes `{ id, label, description, synonyms, children? }`; a matching group or view makes all
  its descendants visible; empty query = everything visible, nothing forced open.

## External surface

**API**

- `GET /api/v1/repositories/:repoId/analytics/tools` (auth / `@PatReadable` unchanged; query params
  unchanged). Response gains, all optional:
  - `fileCategories: { category: string; reads: number; chars: number; activity: number[] }[]` —
    reads = Σ `session_file_stats.file_count`, chars = Σ `byte_count`, session tree, team / personal
    scope; ranked reads desc, then category asc; `[]` when nothing was read.
  - `activity: number[]` on every `tools[]`, `mainAgent[]`, `subAgent[]`, `mcpServers[]` row.
  - `activityBuckets: { start: string (ISO 8601 = request startDate); bucketMs: number; count: number }`;
    `bucketMs = max(3 600 000, ceil(window / 100 / 3 600 000) × 3 600 000)`,
    `count = max(1, ceil(window / bucketMs))`, a tree goes to bucket
    `min(count − 1, floor((rootStart − start) / bucketMs))`.
  - Backward compatible: additions only; older clients ignore them.
- `GET /api/v1/repositories/:repoId/reports/tool-analytics`: response gains `fileCategories` with
  `{ category, reads, chars }` (no `activity`); no `activityBuckets`, no row `activity`. Backward
  compatible.
- `API_INFO.version` (`server/src/pat/api-reference.ts`) `1.0` → `1.1`; JSDoc on every new field,
  OpenAPI document regenerated by `npm run build:openapi`.

**DB**

- None. Reads existing `session_tool_stats`, `session_file_stats`, `sessions`, `logs` through the
  existing indexes; no migration, no backfill.

**Other**

- Client URL: new optional `am=<metric key>` on the Analytics tab, written only for the current
  `av` when it differs from that view's default; absent = default; a `cat:*` key unknown once the
  timeline data loaded is dropped from the URL. `av` values unchanged, so old links and
  `analytics:tools` home pins keep working.
- Usage Ranking report (Reports → Activity, PDF): titles become "Usage Ranking" and the document
  gains a File categories section (Category, Reads, Size (chars)) after MCP servers. Report id
  `tool-analytics` and PDF file prefix unchanged, so saved report links keep working; the new
  section is additive.
- Perf: new scenario `repos:analytics-tools` (and its generated `repos:analytics-tools-heavy`) in
  `server/perf-tests/scenarios.ts`.
- Shipped help (`user-docs/analytics-reports.md` → in-app help), site page and demo-recording
  script follow the new label.

## Test coverage plan

- **Algorithm (new):** doc `docs/knowledgebase/algorithms/usage-activity-buckets.md` + rows
  `docs/algorithm-examples/usage-activity-buckets.json` + a server `*.algo.spec.ts` — bucket axis,
  index clamping, `tools = main + sub`, MCP sum, empty window.
- **Algorithm (new):** doc `docs/knowledgebase/algorithms/view-selector-filter.md` + rows
  `docs/algorithm-examples/view-selector-filter.json` + a client `*.algo.test.ts`. `nav-filter-match`
  rows unchanged (still green after exporting `fieldMatches`).
- **API contract:** `server/test/contract/registry/f20-analytics.ts` — `F20-tools` keeps its tools read;
  new cases for `fileCategories` and for activity / `activityBuckets`. `f21-reports.ts`
  `F21-tool-analytics` drops `sameExpectedAs` and reads its own `tools` and `fileCategories`, asserting
  no `activityBuckets`.
- **Scenario:** a step in `tests/scenarios/view/golden-load.spec.ts` ('tool analytics') checks the
  golden-range axis (`4 h × 84`, start = range start) and internal consistency of the new fields;
  `tests/scenarios/tours/screen-registry.ts` + `tour-04-analytics-reports.spec.ts` move to the
  selector and the new label, with steps that open the popup, filter and pick a metric, check the
  File categories section in the view and the report, the Activity toggle, and `am` across a reload
  and with an unknown `cat:*` key. (The File categories empty state is a static branch on
  `fileCategories: []`, covered by the contract's empty-scope answer.)
- Legacy e2e edits only: `tests/e2e/reports-tab.spec.ts` (title), `tests/e2e/repo-file-categories.spec.ts`
  (metric picker locator).
- Perf: `npm run perf` on `repos:analytics-tools` within 20 % of the pre-change baseline.

## Visual/UX notes

- Usage Ranking: per wireframe `usage-ranking-file-categories.svg` — Activity as the last column in
  Tools, MCP servers and File categories; File categories section under MCP servers with Reads ⓘ
  and Size (chars) ⓘ tooltips and the dashed empty box.
- Toolbar: per wireframe `analytics-view-selector.svg` — one button `<View>` / `<View> › <metric>`
  + "Select…", pin toggle next to it; popup ~820 px right-aligned, filter / tree / explanation /
  footer. The wireframe's "was Tool Analytics" hint is not built (not in the requirements; the old
  name stays findable through synonyms). States: no match (`No views match "…"`,
  empty pane), current item highlighted and scrolled into view on open.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Server: activity and file categories | 6 | perf baseline first, before service edits |
| 2 | Server: contract rows | 3 | pins chunk 1's answers right away |
| 3 | Client: Usage Ranking view | 4 | consumes chunk 1 fields (External surface) |
| 4 | Client: Usage Ranking report | 3 | consumes `fileCategories` totals |
| 5 | Client: view/metric definitions, `am`, filter algorithm | 6 | pure modules the popup builds on; owns all `VIEW_OPTIONS` edits |
| 6 | Client: selector popup and toolbar wiring | 6 | builds on chunk 5 contracts |
| 7 | Tests: golden step, tours, legacy e2e | 5 | after all product chunks |
| 8 | Docs: user help, site, KB | 4 | last |

### Chunk 1 — Server: activity and file categories
`GET …/analytics/tools` returns `fileCategories`, per-row `activity` and `activityBuckets`; the report route returns `fileCategories` totals.
Where: `server/src/logs/analytics/` (tool-analytics service, types, api examples, usage-analytics controller), the reports controller, `server/src/pat/api-reference.ts`, `server/perf-tests/scenarios.ts`, new algorithm doc + rows + spec
- [ ] `repos:analytics-tools` perf scenario exists (90-day range like its neighbours) and a baseline for it was captured in `tmp/perftests/` before the service changes
- [ ] Both routes return the fields per External surface; `loadToolGroups` is unchanged and activity / file categories come from two separate queries with no `logs.body` read
- [ ] File categories honour the team / personal scope and cover the whole session tree; ranking and the empty-scope answer match the requirements
- [ ] Bucket axis, index clamping, `tools = main + sub` and the MCP sum follow the algorithm doc `usage-activity-buckets.md`, whose rows pass in the server algorithm test
- [ ] JSDoc on every new field, `TOOL_ANALYTICS_EXAMPLE` updated, `API_INFO.version` = `1.1`; `npm run build:openapi` passes and every new field's description and example appear in the generated `client/public/openapi/v1.json`
- [ ] Server lint, typecheck and algorithm tests pass; `npm run perf` shows no regression above 20 % for `repos:analytics-tools`

### Chunk 2 — Server: contract rows
Both changed routes are pinned against the DB by the contract registry.
Where: `server/test/contract/registry/` (`f20-analytics.ts`, `f21-reports.ts`)
- [ ] F20 has cases for `tools` (as today), `fileCategories` and activity / `activityBuckets` (axis for the `MONTH` range = 8 h × 90)
- [ ] F21 no longer uses `sameExpectedAs: 'F20-tools'`; it reads its own `tools` and `fileCategories` and asserts no `activityBuckets`
- [ ] `npm run test:contract` passes, including the router meta-test

### Chunk 3 — Client: Usage Ranking view
The view shows Activity charts in all three tables plus the File categories table.
Where: `client/src/viewer/pages/repository/analytics/` (`ToolAnalyticsView.tsx` and new section / chart files), `client/src/models/repositories.ts`
- [ ] Client response type carries the new optional fields per External surface; a response without them renders as before with no errors
- [ ] `MicroBarChart` is its own module-level file and renders per Architecture decisions; hovering a bar shows the bucket's time range and value
- [ ] Tools Activity follows the All / Main agent / Sub-agents toggle; MCP servers and File categories charts cover the session tree
- [ ] File categories table: Category, Reads, Size (chars) via `formatTokens`, Activity, header tooltips, dashed empty state "No file reads in the selected range."; `ToolAnalyticsView.tsx` stays under the component-size threshold

### Chunk 4 — Client: Usage Ranking report
Reports → Activity lists "Usage Ranking"; its PDF has a File categories section.
Where: `client/src/viewer/pages/repository/reports/` (catalog, `ToolAnalyticsReport.tsx`, `usage-report-rows.ts`)
- [ ] Catalog title, description and synonyms and the document title read "Usage Ranking"; report id and PDF prefix unchanged
- [ ] A File categories section follows MCP servers with Category, Reads, Size (chars), the same ranking and empty label as the view, Size via `formatTokens`
- [ ] No Activity column in the report

### Chunk 5 — Client: view/metric definitions, `am`, filter algorithm
Views and metrics carry groups, explanations and defaults; `am` round-trips through the URL; the popup filter exists as a tested pure function.
Where: `client/src/viewer/pages/repository/analytics/` (`analytics-state.ts`, `analytics-url.ts`, `metrics.ts`, `change-surface-metrics.ts`, new controls-predicate and filter modules), `client/src/viewer/pages/map/nav-tree.ts` (export only), new algorithm doc + rows + client test
- [ ] `tools` is labelled "Usage Ranking" with the requirements' description and synonyms (value stays `tools`); `VIEW_OPTIONS` entries have `group` and required `explain` per Architecture decisions, grouped as the requirements list; every metric definition has a required `explain`, per-category ones templated from the category name — a missing text fails typecheck
- [ ] `DEFAULT_METRIC` exists and Files & Tools defaults to `linesChanged` everywhere, including `FilesBarChart`'s fallback
- [ ] `toolbarControlsFor` holds the show / hide predicates now inlined in `AnalyticsControls.tsx`, and the toolbar uses it
- [ ] `am` is parsed and written per External surface: only for the current `av`, absent for the default, static keys validated at once, `cat:*` kept until the category list is known
- [ ] `filterViewTree` follows `view-selector-filter.md`, whose rows pass in the client algorithm test; `nav-filter-match` rows still pass
- [ ] Client lint, typecheck and algorithm tests pass

### Chunk 6 — Client: selector popup and toolbar wiring
One selector button replaces the View dropdown and the four metric dropdowns.
Where: `client/src/viewer/pages/repository/analytics/` (new selector popup and explanation-pane files, `AnalyticsControls.tsx`, `RepositoryAnalytics.tsx`), the repository view-state hook (`useRepositoryViewState.ts`)
- [ ] The toolbar has one button showing `<View>` / `<View> › <metric>` + "Select…", the pin toggle beside it, no `MetricSelect` left; other controls unchanged
- [ ] The popup shows the four groups → views → metrics (Files & Tools per-category metrics included), filter, explanation pane with the controls list from `toolbarControlsFor`, and the footer with the "All views (Ctrl+K)" link
- [ ] Click / Enter / arrow / Esc behaviour, highlight-and-scroll of the current item and focus return follow the requirements' Behaviour list
- [ ] Choosing a metric applies view and metric in one step and writes `am`; a view with metrics only expands / collapses on click or Enter (changed 2026-12-28: no per-view metric memory)
- [ ] An unknown `cat:*` key renders the default and is removed from the URL once the timeline data has loaded
- [ ] `AnalyticsControls.tsx` and `RepositoryAnalytics.tsx` stay under the component-size threshold; no browser console errors on the Analytics tab

### Chunk 7 — Tests: golden step, tours, legacy e2e
The changed UI and the golden data are covered by scenario steps.
Where: `tests/scenarios/view/golden-load.spec.ts`, `tests/scenarios/tours/`, `tests/e2e/reports-tab.spec.ts`, `tests/e2e/repo-file-categories.spec.ts`
- [ ] The golden-load 'tool analytics' step checks the golden-range axis and the internal consistency listed in the Test coverage plan
- [ ] Screen registry entries for `tools` and `tool-analytics` use "Usage Ranking" and expect the File categories section (view and report); tour-04 switches views via the popup and has one step that opens it, filters and picks a metric
- [ ] tour-04 checks that the Usage Ranking Activity bars change with the All / Main agent / Sub-agents toggle, that a chosen metric survives a reload (`am`), and that a URL with an unknown `cat:*` key falls back to the default and loses `am`
- [ ] The two legacy e2e specs get only label / locator edits and pass
- [ ] Touched scenarios pass on the dev stand (`@` tags of golden-load and tour-04)

### Chunk 8 — Docs: user help, site, KB
Shipped help and docs describe the selector and Usage Ranking.
Where: `user-docs/analytics-reports.md`, `site/pages/features.html`, `scripts/site/record-demo.mjs`, `docs/qaa-overview/scenarios/03-session-view-reports-golden.md`, `docs/knowledgebase/` (`session-metrics-scope.md`, `legacy-design-decisions-map.md`, `algorithms/` index entries, `index.md` if needed)
- [ ] `user-docs/analytics-reports.md` describes the view selector, lists Usage Ranking (tools, MCP servers, file categories, activity charts) in "Available views" and renames the report entry
- [ ] No "Tool Analytics" mention of this view or report remains in the site page, the demo script, the S-REPT-03 docs (`docs/qaa-overview/scenarios/03-session-view-reports-golden.md`, `docs/qaa-overview/13-new-test-suite.md`) or the `ToolAnalyticsSort.tsx` header comment
- [ ] KB: `session-metrics-scope.md` usage-views row renamed with the new tables; `legacy-design-decisions-map.md` T-4 row updated; both new algorithm docs listed wherever algorithm docs are indexed
- [ ] `npm run build:help` and `npm run build` pass
