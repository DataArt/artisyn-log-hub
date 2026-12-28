---
type: "Research"
title: "Plan research findings 1 — Usage Ranking and tree view selector"
description: "Verbatim research-subagent report used for impl-plan.md (2026-12-28)."
---

## Requirements summary
GH-294 / T-4. Analytics view `tools` is renamed **"Usage Ranking"**. The value `tools`, `av=tools` and the pin `analytics:tools` stay the same. The view gets three additions:
- a ranked **File categories** table: Category, Reads = Σ`file_count`, Size (chars) = Σ`byte_count`, Activity. It covers the whole session tree. Team view reads team rows, personal view reads the caller's own rows. There is no Top N cap, and the empty state is a dashed box.
- an **Activity** micro bar chart (inline SVG, 200 px wide) in every row of the Tools, MCP servers and File categories tables. The Tools chart follows the All / Main / Sub toggle.
- extra fields on `GET …/analytics/tools`, all optional and additive: `fileCategories[]`, `activity[]` on each tools / mainAgent / subAgent / mcpServers row, and `activityBuckets {start, bucketMs, count}`. `bucketMs = max(1h, ceil(window/100/1h)·1h)` and `count = ceil(window/bucketMs)`. A whole tree counts in the bucket of its root's start. These come from two new lean SQL queries; `loadToolGroups` is not changed. `build(…, { activity })`: the report route passes `false` and returns `fileCategories` totals only, with no `activityBuckets`.

The report `tool-analytics` (Reports → Activity, PDF) is renamed "Usage Ranking" and gets a File categories section with no activity. Its id and PDF prefix stay.

In the toolbar, the View dropdown and the 4 `MetricSelect`s are replaced by one "Select…" button. It opens an ~820 px popover:
- a filter field;
- a grouped tree (4 groups → views → metrics), which needs a new `group` field on `VIEW_OPTIONS`;
- an explanation pane, from a new required typed `explain` field. Its "works with" controls list is derived from the toolbar predicates;
- a footer, and full keyboard support.

A new URL param `am=<metric key>` holds the metric; `cat:*` keys are validated late. Each view gets one default metric (Files & Tools = `linesChanged`). Other required work: a new perf scenario `repos:analytics-tools`, contract rows for both routes, a golden-load step, tour updates, and updates to user-docs, the site and record-demo. An `open_questions_ru.md` exists; its only question is answered (add the perf scenario) and is already in requirements.md.

## Wireframes
- `wireframes/usage-ranking-file-categories.svg`:
  - Toolbar: only the range, Branches, Users and Tags controls plus the "Usage Ranking  Select… ▾" button. No Group by and no layout toggle (as today).
  - Tools table: the existing columns plus "Activity NEW" at the end.
  - MCP servers table: Server, Calls, Failures, Unresolved, Activity.
  - File categories section: subtitle "what the sessions read, per category (repository settings → File categories)". Columns Category, Reads ⓘ, Size (chars) ⓘ, Activity. Sample rows source 286 / 1.9 M, tests 74 / 412 K, docs, config, "(uncategorised)" 7 / 12 K.
  - Note: the real stored fallback category is `code` (`claude-extractor.ts` `DEFAULT_FILE_CATEGORIES` comment: "'code' is the implicit fallback"), so "(uncategorised)" is illustrative only.
- `wireframes/analytics-view-selector.svg`:
  - The button shows "Files & Tools › Reads: source  Select… ▾", with ☆ next to it.
  - The popup has a filter placeholder `Filter views and metrics… (e.g. "mcp", "cost per line", "images")`. Groups are written in caps (TIME & MONEY, CODE CHANGES, TOOLS, MCP & VISION, ACTIVITY). ▸ / ▾ mark views with metrics, and Usage Ranking carries a "was Tool Analytics" hint.
  - Right pane: title "View › metric", one description line, ANSWERS bullets, HOW TO READ IT bullets, and WORKS WITH chips (time window, Group by, branches, users, tags, effort, layout).
  - Footer: "↑ ↓ move · → ← expand / collapse · Enter select · Esc close" and "All views (Ctrl+K) →".
  - The wireframe labels category metrics "Reads: source" / "Size: source". The current `buildFilesMetrics` labels are `${cat} files accessed` / `${cat} bytes read`. Requirements say the metrics come "from `buildFilesMetrics`", so the plan must decide whether to relabel them. The requirement text itself does not ask for a relabel.

## Knowledgebase
- `docs/knowledgebase/session-metrics-scope.md` §~435–470, the usage views table: tree-wide scope (root plus all sub-agents). Rules: `unresolved` is not a failure, no summed tool time, ≈ medians. The row "Tool Analytics (`tools`)" needs the rename and the new tables.
- `docs/knowledgebase/db-tables.md` § session_cause_stats / session_file_stats (~l.414–430): rows are scoped by nullable `team_id` / `user_id`. "team view reads `team_id = T`, personal view reads `user_id`. Never mixed." Paths are repo-relative before category matching.
- `docs/knowledgebase/db_state.sql`:
  - `session_file_stats(session_id, category_name, file_count, byte_count, team_id, user_id)`; indexes: `idx_session_file_stats_session_id` plus partial unique indexes per team / user.
  - `session_tool_stats` index: `idx_session_tool_stats_session_id`, unique `(session_id, tool_name)`.
  - **`sessions` has no `start_time` column.** The root start is `logs.start_time` of the artisyn log, which Phase A returns as `ScopedRootSession.startTime`.
- `docs/knowledgebase/server-conventions.md`:
  - Never read transcripts in analytics endpoints.
  - Drizzle array-binding gotcha: use the `sessionIdsArray` literal pattern, never `= ANY($n::text[])`.
  - Perf framework (`server/perf-tests/`, `npm run perf`, 20 % gate). Baselines live in `tmp/perftests/`; budgets are in `budgets.json`.
- `docs/knowledgebase/public-api.md` § Compatibility rule: additions are allowed and **raise the minor number of `API_INFO.version`** (`server/src/pat/api-reference.ts`, currently `'1.0'`). JSDoc is required on every field, and `npm run build:openapi` fails on a missing description or example. Both routes are `@PatReadable`.
- `.claude/rules/server.md` § API descriptions: write for a reader who sees only the API reference, and have a fresh subagent review the descriptions.
- `docs/knowledgebase/algorithms/nav-filter-match.md`: `matchNavFilter` / `fieldMatches` in `client/src/viewer/pages/map/nav-tree.ts`. Word prefix match, or a substring match from 3 characters on; fields are tried in the order label → synonyms → description; all words must match. **Rule 7: containers are never matched, only leaves.** This conflicts with the requirement "a matching group or view shows all its children" (see Open gaps). Rows file: `docs/algorithm-examples/nav-filter-match.json`; test: `nav-tree.algo.test.ts`.
- `docs/knowledgebase/ui-principles.md`:
  - Chart patterns.
  - "Popups and tooltips must never leave the viewport": use `ViewportPopover` / `HoverPopover` (`client/src/viewer/components/ViewportPopover.tsx`), never hand-rolled positioning. This applies to the micro-chart bar hover.
  - One light tooltip style (`bg-popover`…).
  - Empty states are per chart.
- `docs/knowledgebase/client-routing-and-layout.md`: URL state rules. Home pins are the `home.pins` user setting (`client/src/viewer/lib/home-pins.ts`, `view: 'analytics:<av>'`).
- `docs/knowledgebase/client-component-map.md` l.84: the Analytics folder holds `analytics-url.ts`.
- `docs/knowledgebase/test/index.md`, `test/scenarios.md`: scenario / contract conventions.
- `docs/knowledgebase/user-docs-and-site.md`: rules for user-docs, the help generator and the site.
- There is no dedicated KB article on tool analytics or file categories. `legacy-design-decisions-map.md` l.35 lists T-4 "Top Used … Not implemented"; it should be updated.

## Existing patterns
**Server**
- `server/src/logs/analytics/tool-analytics.service.ts`:
  - `build(repoIds, scope)` → `loadScopedRootSessions` (Phase A) → `loadToolGroups(rootIds)`, which uses `WITH RECURSIVE ${descendantSessionsCte(idsArray)}`, `is_main = depth = 0` and jsonb histogram / src CTEs.
  - `buildToolAnalytics(groups)` is a pure fold with `rank()` (calls desc, then `localeCompare` by name).
  - `rollupMcpServers(rows)` groups rows by the `mcp__<server>__` prefix.
  - `emptyResponse()` handles no roots; it must now also return `activityBuckets` and `fileCategories: []`.
- `server/src/logs/analytics/scoped-sessions.sql.ts`:
  - `AnalyticsScope` already carries `teamId?`, `requesterUserId`, `startDate` / `endDate` as `Date`. That is enough for both the file scope filter and the bucket axis.
  - `ScopedRootSession.startTime` is ISO. `sessionIdsArray()`, `textList()` and `num()` are the helpers to use.
  - Phase A filters `l.start_time >= start AND <= end` (inclusive end).
- `server/src/logs/session-tree.sql.ts` `descendantSessionsCte(rootIdsArray)`: columns `id, session_id, parent_session_id, root_id, depth`; depth is capped at 50; deleted sessions are excluded.
- File-category scope filter to copy:
  - `server/src/logs/repositories.controller.ts` ~l.3824–3845 (timeline): `teamId !== undefined ? sfs.team_id = ${teamId} : sfs.user_id = ${user.id}`. This route reads root rows only.
  - Tree + scope example: `server/src/logs/turn-end-cost-advisor/turn-end-cost-advisor.service.ts` `loadFileUsage()` (~l.356–380). It runs `descendant_sessions JOIN session_file_stats … AND ${scopeFilter} GROUP BY category_name ORDER BY file_count DESC, category_name ASC`, with `ds.depth > 0` only; the new query takes all depths.
- Routes:
  - `server/src/logs/analytics/usage-analytics.controller.ts` `getToolAnalytics`, which calls `resolveScope()` → `toolAnalyticsService.build(repoIds, scope)`.
  - `server/src/logs/reports/reports.controller.ts` l.758 `getToolAnalyticsReport` (same DTO, `resolveUsageScope`).
  - Both use `@PatReadable({ example: TOOL_ANALYTICS_EXAMPLE })`.
- `server/src/logs/analytics/analytics-query.ts` `parseAnalyticsQuery`: validates that both dates exist and are valid. **It does not check `endDate > startDate`.**
- Types: `server/src/logs/analytics/usage-analytics.types.ts` `ToolAnalyticsResponse` (l.81) has JSDoc per field. Its client twin is `client/src/models/repositories.ts` l.706. Examples: `usage-analytics.api-examples.ts` `TOOL_ANALYTICS_EXAMPLE` (l.57).

**Client**
- `client/src/viewer/pages/repository/analytics/AnalyticsControls.tsx` (18 008 B, close to the 20 KB forced-split limit):
  - Toolbar predicates: `isBudgetBurn`, `showGroupBy = !isUsageAnalyticsView(view) && !isBudgetBurn` (Group by and layout), `showBranchFilter` / `showUserFilter` props, `effortAvailable`, tags shown `!isBudgetBurn`, time window shown `!isBudgetBurn`.
  - The View `Select.Root` and 4 `MetricSelect`s sit at l.367–432; `PinToggle` uses `view: analytics:${state.view}`.
  - "Derived controls list" means factoring these predicates out into a pure function.
- `analytics-state.ts`: `AnalyticsState` (no metric field today), `VIEW_OPTIONS {value,label,description,synonyms}` (l.67), `DEFAULT_STATE`, `deriveStartEnd`.
- `analytics-url.ts`: `analyticsFromParams` uses an `av` whitelist; `applyAnalyticsToParams` writes `av` only when ≠ work-time.
- `RepositoryAnalytics.tsx` (17 424 B):
  - Holds `filesMetric` (`'linesChanged'`), `visionMetric`, `productivityMetric` and `changeSurfaceMetric` as local `useState`.
  - `filesMetrics = buildFilesMetrics(categories from timelineQuery.data[].fileStatsByCategory)` (l.258) is the "cat list loaded" signal for `am` validation.
- **Remount on view change:** `RepositoryTeamWideTabs.tsx` l.65 renders `<RepositoryAnalytics key={searchParams.get('av') ?? 'work-time'} …>`. A view change remounts the component and drops the local metric state. "Current metric per view in this page session" therefore needs state above this key (or a module / session store).
- URL write path: `useRepositoryViewState.ts` `handleAnalyticsStateChange` (l.293) calls `applyAnalyticsToParams` and uses replace unless the view changed (a view change pushes a history entry).
- Metric definitions:
  - `metrics.ts`: `FilesMetricDef`, `buildFilesMetrics(categories)` → `cat:${cat}:files` / `cat:${cat}:bytes` plus static `filesEditedWritten`, `linesChanged`; `VISION_METRICS`, `PRODUCTIVITY_METRICS`.
  - `change-surface-metrics.ts`: `CHANGE_SURFACE_METRICS`, `DEFAULT_CHANGE_SURFACE_METRIC`.
- **Default mismatch to fix:** in `FilesBarChart.tsx` l.265 the fallback is `filesMetrics[filesMetrics.length - 2]`, which is `filesEditedWritten`. `RepositoryAnalytics` defaults to `linesChanged`.
- `MetricSelect.tsx` is the generic Radix Select; it will become unused.
- `UsageAnalyticsPanel.tsx`: `isUsageAnalyticsView`, `USAGE_VIEWS`, query key `['usage-analytics-tools', …]` → `fetchToolAnalytics` (`client/src/viewer/api.ts` l.1565).
- `ToolAnalyticsView.tsx` (11 972 B):
  - Agent toggle `rowsForScope` (tools / mainAgent / subAgent). Sortable headers come from `ToolAnalyticsSort.tsx`, so the plan must decide whether Activity is sortable.
  - MCP section with the dashed empty box `h-24 … border border-dashed rounded-md` and the text "No MCP tool activity in the selected range."
  - It uses `@/ui/table`, `Tooltip` and `formatCount` / `formatCountOrDash` (`@/lib/usage-analytics-format`).
- Size formatter: `client/src/viewer/lib/format.ts` `formatTokens` (gives `1.9M` / `412.0K`). `log-parser.ts` has `formatCompact`; `metrics.ts` has a private `formatBytes` (KB/MB, not chars).
- Micro-chart precedent: `client/src/viewer/components/top-nav/LiveSparkline.tsx`. It has a pure `sparklineBars(values)`, bars scaled to their own max, rects only for v>0, a `MIN_BAR` height, whole-pixel `crispEdges` inline SVG and no D3.
- Popover: `client/src/viewer/ui/popover.tsx` (Radix; `PopoverContent` supports `align`, default `w-72 p-4`). It is already used in `AnalyticsControls` for Branches / Users.
- Other `VIEW_OPTIONS` consumers:
  - `pages/map/useNavTreeInput.ts` l.293 (`analyticsViews: VIEW_OPTIONS` → All views map; keep it flat).
  - `pages/main/home/home-queries.ts` (pin labels).
  - `pages/repository/otel/OtelChartControls.tsx`.
- Report:
  - `client/src/viewer/pages/repository/reports/ToolAnalyticsReport.tsx`: `UsageReportDocument` `sections[]` `{title, subtitle, columns, rows, footnote?, emptyLabel}`, `pdfFilePrefix="tool-analytics"`.
  - Row builders: `reports/usage-report-rows.ts` (`MCP_TABLE_COLUMNS`, `buildMcpTableRow`); add `FILE_CATEGORY_TABLE_COLUMNS` / a row builder there.
  - Catalog entry: `reports/report-catalog.ts` l.124–135.

**Tests**
- Contract:
  - `server/test/contract/registry/f20-analytics.ts` `F20-tools` (l.322) uses `ROOTS_AND_TREES` (roots plus a `tree(root_id,id,session_id)` CTE), `MONTH = {2026-01-01, 2026-01-31}` and `read {sql, shape:'array', path:'tools', sortBy, fields}`.
  - `ReadSpec` allows one read per case, so new fields need extra cases (for example `F20-tools-file-categories` with `path: 'fileCategories'`, and activity via `as: 'json'`). `bodyMatches` can pin `activityBuckets`.
  - `f21-reports.ts` `F21-tool-analytics` (l.805) uses `sameExpectedAs: 'F20-tools'`, which compares whole answers (`run-case.ts` l.900). **This will fail once the report drops `activity` / `activityBuckets`**, so the row needs its own `read`.
  - Router meta-test: `routes.contract-spec.ts`.
- Golden: `tests/scenarios/view/golden-load.spec.ts` step 'tool analytics' (l.365) inside test l.272, using `getJson(golden, '/analytics/tools', golden.range)` and expected values from `tests/golden/repo-gold.expected.json` (`tools`, `toolCalls`, range `2026-01-05T00:00Z`–`2026-01-18T23:59:59.999Z`). **There are no file-category or activity literals yet.** New literals would also need re-derivation in `tests/golden/check-arithmetic.mjs`. `gs-01-simple/expected.json` has a per-file `category` (e.g. docs).
- Tours:
  - `tests/scenarios/tours/screen-registry.ts` l.614 `['tools','Tool Analytics',{expectTestId:'tool-analytics-view'}]` and l.639 `['tool-analytics','Tool Analytics']`.
  - `tests/scenarios/tours/tour-04-analytics-reports.spec.ts` l.60–66 switches views with `getByRole('combobox').filter({hasText: previous label})` → `getByRole('option')` and checks `combobox` hasText label. It must be rewritten for the popup.
- Legacy e2e:
  - `tests/e2e/reports-tab.spec.ts` l.267: title only.
  - **`tests/e2e/repo-file-categories.spec.ts` l.145 (`@core`)** opens the Files metric with `page.locator('button[role="combobox"]').last()` and expects `test_category_1` and `/Lines changed|Files edited/`. This breaks once the MetricSelect is gone: the last combobox becomes Group by. Requirements do not list it.
- Perf: in `server/perf-tests/scenarios.ts`, `repoReadScenarios()` holds a `[name, desc, path]` list with `${r}/analytics/…?${dates}` (90-day range). Adding `repos:analytics-tools` there also creates `repos:analytics-tools-heavy` automatically (heavy repo). `budgets.json` has absolute p95 budgets only for some `-heavy` scenarios (optional).

**Docs / other "Tool Analytics" strings**
- `user-docs/analytics-reports.md` l.43 (views table) and l.87 (Reports → Activity is a bullet list, not a table).
- `site/pages/features.html` l.149.
- `scripts/site/record-demo.mjs` l.170 (list of view labels).
- `client/.../ToolAnalyticsSort.tsx` header comment.

**Computed bucket axes** (formula from the requirements, run with node):

| Window | ms | bucketMs | count |
|---|---|---|---|
| 1d | 86 400 000 | 1 h | 24 |
| 2d | | 1 h | 48 |
| 3d | | 1 h | 72 |
| 1w | | 2 h | 84 |
| 2w | | 4 h | 84 |
| 1m (30d) | 2 592 000 000 | 8 h (28 800 000) | 90 |
| Contract `MONTH` 2026-01-01..01-31 | 2 592 000 000 | 8 h | 90 |
| Golden range (14 d − 1 ms) | 1 209 599 999 | 4 h | 84 |
| Perf 90 d | 7 776 000 000 | 22 h (79 200 000) | 99 |
| Custom single day (00:00:00–23:59:59) | 86 399 000 | 1 h | 24 |
| 365 d | | 88 h | 100 |
| Zero window | 0 | 1 h | 0 |

## Open gaps
1. **The root start-time source.** The requirements say "joined to the root's `sessions.start_time`", but `sessions` has no such column. Options:
   - pass Phase A's `startTime` per root (e.g. a `unnest(ids::bigint[], starts::timestamptz[])` literal, minding the Drizzle array gotcha);
   - join `logs l ON l.session_id = root_id AND l.log_type='artisyn'`, which can duplicate if a session has several artisyn / log_repositories rows;
   - group by `root_id` in SQL and bucket in TypeScript.
2. **The last bucket overflows on an inclusive end.** Phase A includes `start_time <= endDate`. When the window divides exactly (e.g. contract `MONTH`: 2 592 000 000 / 28 800 000 = 90), a root starting exactly at `endDate` gets index 90 = `count`, which is out of range. The index needs clamping to `count − 1`, or an explicit rule.
3. **`endDate <= startDate`** gives `count` 0 or negative. `parseAnalyticsQuery` does not reject it, so the plan must choose a 400 or a clamp.
4. **Filter semantics vs nav-filter-match rule 7.** Showing all children when a group or view matches is not what `matchNavFilter` does. The plan must choose between:
   - a new pure tree filter reusing `fieldMatches`, which is not exported today. It probably needs its own algorithm doc and rows file, under the "algorithm only with doc" policy;
   - extending nav-filter-match with new rows.

   The first-match-highlight and the "No views match" behaviour are new as well.
5. **No algorithm doc for the bucket axis / activity assembly.** The plan must decide whether the bucket formula and the `tools[] = main + sub` and MCP sum logic are tested only through contract and golden, or get a new algorithm doc + rows + `*.algo.spec.ts`.
6. **Contract F21.** `sameExpectedAs: 'F20-tools'` breaks once the report differs (no activity, no buckets). F21 needs its own `read` row(s), and F20 needs extra cases for `fileCategories` and activity, since there is one read per case.
7. **Golden literals.** `repo-gold.expected.json` has no file-category or activity values. The golden step needs new literals plus `check-arithmetic.mjs` derivation, or internal-consistency checks only (Σactivity = calls, `activityBuckets` = {start, 14 400 000, 84}).
8. **Legacy `@core` e2e** `tests/e2e/repo-file-categories.spec.ts` l.145 depends on the metric combobox. It needs a locator update to the new popup (an edit, not a new spec). Requirements do not mention it.
9. **Per-view "current metric" state** must sit above `RepositoryAnalytics`, because it remounts on `av` (`key`). `am` also needs a place in `AnalyticsState` / `applyAnalyticsToParams`. `cat:*` validation must wait for `timelineQuery`, but `RepositoryAnalytics` enables that query only for timeline views.
10. **Shared response type for two shapes.** The report returns no `activity` / `activityBuckets`, so the fields must be optional in `ToolAnalyticsResponse`. It is unclear whether the single `TOOL_ANALYTICS_EXAMPLE` should show activity, which the report never returns; separate examples are an option.
11. **`API_INFO.version`** should go `1.0` → `1.1` under the public-api compatibility rule. Requirements do not mention it.
12. **Size formatter.** No existing "chars" K/M formatter for the view. `formatTokens` gives `412.0K`, while the wireframe shows `412 K`. The plan must pick or add one, shared with the report row.
13. **Micro-chart details not specified:**
    - whether the Activity column is sortable in the sortable Tools table;
    - whether the hover tooltip uses `HoverPopover` / `ViewportPopover`;
    - the minimum bar height;
    - bar width when `count` < 100 (200 px / count).
14. **Metric labels.** The wireframe says "Reads: source"; the code says "source files accessed". Rename or keep. Explanation texts must also be written for `VISION_METRICS`, `PRODUCTIVITY_METRICS`, `CHANGE_SURFACE_METRICS` and the static files metrics (a new required field).
15. **Component size.** `AnalyticsControls.tsx` is 18 KB and `RepositoryAnalytics.tsx` 17.4 KB, both near the 20 KB forced split. The selector, explanation pane and File categories section should be separate files.
16. **Category name.** The stored fallback category is `code`, not "(uncategorised)" as the wireframe shows.
17. **Tools not used.** I did not use the `ce` graph: the structural answers were confirmed by direct reads and grep of the files above.
