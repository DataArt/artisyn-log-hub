---
type: "Task"
title: "Usage Ranking view and a tree view selector in Analytics"
description: "Analytics: Tool Analytics (view and report) is renamed Usage Ranking and gets a ranked File categories table plus per-row activity micro charts (Tools, MCP servers, File categories); the View and metric dropdowns are replaced by one Select… button opening a grouped tree popup with explanations."
---

# T-4: Usage Ranking view and a tree view selector in Analytics

**Status:** done
**Archived:** 2026-12-29
**Priority:** medium
**Type:** feature
**Module(s):** server (`analytics/tools`, Tool Analytics report route), client (Analytics toolbar, Usage Ranking view, Reports → Usage Ranking report), user docs
**Owner:** denis.tsyplakov
**Created:** 2026-06-14
**Tracker:** GH-294 https://github.com/DataArt/artisyn-log-hub/issues/294

## Description

Four changes, on the repository **Analytics** and **Reports** tabs:

1. **Tool Analytics is renamed "Usage Ranking"**, because it now ranks more than tools.
2. **Usage Ranking gets** a ranked **File categories** table (what the sessions read, per file
   category) and an **Activity** micro chart in each row of the **Tools**, **MCP servers** and
   **File categories** tables.
3. **One view selector**: the View dropdown and the per-view metric dropdown are replaced by one
   button that opens a grouped tree popup, with an explanation of each view and metric.
4. **The Tool Analytics report** (Reports → Activity, PDF) follows the view: it is renamed
   "Usage Ranking" and gets the File categories table.

No new analytics view and nothing in the session scope. What the original "Top Used" view
asked for already exists elsewhere:

| Original "Top Used" section | Where it already lives |
|---|---|
| MCP servers ranked by calls (repository) | Usage Ranking → MCP servers table (session tree, failures, unresolved) |
| Vision sessions ranked by images (repository) | Vision view, Horizontal (ranking) layout |
| MCP servers (one session) | Session → Usage tab, MCP server table |
| File categories and Vision (one session) | Session → Info tab (file stats per category, Vision section) |

![Usage Ranking with the File categories table and Activity columns in all three tables](wireframes/usage-ranking-file-categories.svg)

![Analytics view selector: tree popup](wireframes/analytics-view-selector.svg)

## Functional Requirements

### Rename Tool Analytics → Usage Ranking

- `VIEW_OPTIONS` label "Usage Ranking", description "Tools, MCP servers and file categories
  ranked, with activity"; synonyms keep the old ones and add `tool analytics`, `files`,
  `categories`, `mcp`.
- The view value stays `'tools'`: `av=tools` links, home pins (`analytics:tools`) and the nav
  tree keep working.
- Every user-facing "Tool Analytics" label of this view follows (view header, help, All views
  page via `VIEW_OPTIONS`).

### File categories table

- New section **File categories** in the Usage Ranking view (`ToolAnalyticsView.tsx`), below
  the MCP servers table.
- Columns: Category (monospace), Reads, Size, Activity.
  - Reads = sum of `session_file_stats.file_count` (Read calls; a file read twice counts twice).
    Header tooltip says so.
  - Size = sum of `byte_count` (characters of the returned text), shown human-readable (K / M);
    header "Size (chars)" with a tooltip.
- Rows ranked by Reads descending, ties by category name ascending. Rows = every distinct stored
  category name with at least one read in scope (no Top N cap); configured categories with no
  reads are not listed; stored names no longer in the config are listed as stored.
- Counts cover the whole session tree (root + sub-agents) of the sessions in scope, like the
  MCP servers table; the All / Main agent / Sub-agents toggle does not split it.
- Category rows follow the effective file-category scope the timeline route already uses:
  team view reads the team's `session_file_stats` rows, personal view the caller's own.
- Empty state (exactly when `fileCategories` is empty): dashed box "No file reads in the selected
  range.", same style as the MCP servers empty state.

### Activity micro chart

- An **Activity** column in all three tables: Tools, MCP servers and File categories.
- Plotted value: calls of that tool / MCP calls of that server / reads of that category.
- The Tools table's Activity follows the All / Main agent / Sub-agents toggle like the rest of
  that table: each row plots the calls of the rows the toggle shows (`tools[]`, `mainAgent[]` or
  `subAgent[]`). The MCP servers and File categories charts always cover the session tree.
- Buckets over the selected window (exact formula in the API section), at most ~100 buckets; the
  counts of a whole session tree (root and sub-agents) go to the bucket of the root session's
  start time.
- Bar height is relative to the row's own peak bucket; rects only for non-zero buckets; a
  baseline rule under the bars; 200 px wide, row height ~22 px; pure inline SVG, no D3.
- Hovering a bar shows the bucket's time range and value.

### API (`GET /api/v1/repositories/:repoId/analytics/tools`)

- New optional response fields (backward compatible — old clients ignore them, a new client
  treats a missing field as "no data"):
  - `fileCategories: { category, reads, chars, activity }[]`;
  - `activity` on each `tools[]`, `mainAgent[]`, `subAgent[]` and `mcpServers[]` row;
  - `activityBuckets: { start, bucketMs, count }` describing the shared bucket axis.
- `activity` is an array of `count` integers aligned to `activityBuckets`.
- Bucket axis: `start` = the request's `startDate` as an ISO 8601 string (not floored);
  `bucketMs` = max(3 600 000, ceil((endDate − startDate) / 100 / 3 600 000) × 3 600 000);
  `count` = ceil((endDate − startDate) / bucketMs), the last bucket may be partial; a tree's
  bucket index = floor((root.start_time − start) / bucketMs).
- No sessions in scope: `fileCategories: []`, `activityBuckets` still computed from the window,
  every row array empty.
- Computed in SQL from the stored per-session rows (`session_tool_stats`,
  `session_file_stats`) over the session tree; no `logs.body` read, no new table, column,
  migration or backfill. Query plan:
  - the existing `loadToolGroups` query (with its jsonb histogram / source CTEs) stays unchanged;
  - tool activity: one separate lean query over `descendant_sessions` (it carries `root_id` and
    `depth`) joined to the root's `sessions.start_time` and `session_tool_stats`,
    `GROUP BY is_main, tool_name, bucket`, no jsonb columns; `mainAgent[]` / `subAgent[]` split by
    depth (depth 0 = the session itself) as today, `tools[]` = their sum;
  - file categories: one query over the same tree joined to `session_file_stats`, with the same
    `team_id` / `user_id` scope filter as the timeline route, grouped by `category_name, bucket`
    (totals = sum of the buckets);
  - `mcpServers[]` activity is summed from the tool rows' arrays in `rollupMcpServers`.
- `ToolAnalyticsService.build()` takes an option `{ activity: boolean }`: `analytics/tools` passes
  `true`; the report route `GET /api/v1/repositories/:repoId/reports/tool-analytics` passes
  `false` and returns `fileCategories` (totals only, `activity` absent) and no `activityBuckets`.
- Both routes' JSDoc and the shared OpenAPI example `TOOL_ANALYTICS_EXAMPLE`
  (`usage-analytics.api-examples.ts`) get the new fields.

### Usage Ranking report (was Tool Analytics, Reports tab)

- The report is renamed: catalog entry title (`report-catalog.ts`) and document title
  (`ToolAnalyticsReport.tsx`) become "Usage Ranking"; description "Tools, MCP servers and file
  categories ranked."; synonyms keep the old ones and add `tool analytics`, `files`,
  `categories`, `mcp`.
- The report id `tool-analytics` and the PDF file prefix stay, so saved report links and the
  report route need no change.
- A new **File categories** section after "MCP servers": columns Category, Reads, Size (chars),
  same data, ranking, scope and empty label as the view's table. It reads the new
  `fileCategories` field of the same service response the report already uses.
- The report gets no Activity column (a PDF table of text cells; the micro charts are a view
  feature).

### View selector (tree popup)

- The View dropdown and the four metric dropdowns (`MetricSelect` for Files & Tools, Vision,
  Productivity, Change Surface) in `AnalyticsControls.tsx` are replaced by **one button** in
  the View dropdown's place. The button shows the current choice — `<View>` or
  `<View> › <metric>` — and a "Select…" affordance. The pin toggle stays next to it; every
  other toolbar control is unchanged.
- The button opens a popup (~820 px, right-aligned to the button, within the viewport) with:
  - a **filter field** on top, matching label, description and synonyms with the existing
    `nav-filter-match` rules; non-matching branches are hidden, matching ones expanded;
  - a **tree** on the left: groups → views → metrics;
  - an **explanation pane** on the right for the highlighted item: what it shows, the
    questions it answers, how to read it (units, what is counted, root-only vs session tree),
    and which toolbar controls apply to it (time window, Group by, branches, users, tags,
    effort, layout);
  - a **footer** with the keyboard hints and an "All views (Ctrl+K)" link.
- Groups (a new `group` field on `VIEW_OPTIONS`):
  - **Time & money** — Work Time, Cost, Token Breakdown, Cache Read Ratio, Budget Burn;
  - **Code changes** — Files & Tools, Change Surface, Productivity, Productivity Counters;
  - **Tools, MCP & vision** — Usage Ranking, MCP Invocations, Vision;
  - **Activity** — Active Sessions, Log Lines.
- Metrics are children of their view: Files & Tools (static metrics plus one Reads / Size pair
  per file category, from `buildFilesMetrics`), Vision, Productivity, Change Surface.
- Behaviour:
  - clicking a metric, or a view without metrics, applies it and closes the popup;
  - clicking a view with metrics only expands or collapses it; the screen changes when a metric is
    chosen (changed 2026-12-28 after the owner's check: expanding must not switch the view);
  - the current selection is highlighted and scrolled into view when the popup opens;
  - keyboard: ↑ ↓ move, → ← expand / collapse, Enter = click (on a view with metrics it expands
    or collapses; on a metric or a view without metrics it applies and closes), Esc close; focus returns to the button on close.
  - filter: when a group or view matches, all its children are shown; the first match is
    highlighted as the filter changes; with no match the tree shows `No views match "<text>"`
    and the explanation pane is empty.
- The explanation texts live next to the definitions (`VIEW_OPTIONS`, `metrics.ts`,
  `change-surface-metrics.ts`) as a required typed field (e.g.
  `explain: { shows; questions[]; howToRead }`), so typecheck catches a missing one, not in the
  popup component. Per-category file metrics get a text templated from the category name. The
  "controls that apply" list is derived from the same per-view predicates `AnalyticsControls.tsx`
  uses to show or hide each control, not a hand-kept list.
- URL: the view stays `av=<view>`; the metric gets a new optional `am=<metric key>` param
  (absent = the view's default metric), so old links keep working and a chosen metric survives a
  reload. `am` is parsed in `analyticsFromParams` / written in `applyAnalyticsToParams`
  (`analytics-url.ts`) for the current `av` only. Static keys are validated at once; a `cat:*`
  key is kept until the timeline data behind `buildFilesMetrics` has loaded, then an unknown key
  renders the view's default and is removed from the URL. A view change sets `am` to the
  chosen metric, or removes it for a view without metrics. Each view has one default
  metric (Files & Tools = `linesChanged`), and `FilesBarChart`'s own fallback uses it.
- The All views page (`#/map`) keeps its flat list of analytics views.

## Non-Functional Requirements

- Response fields get JSDoc descriptions (OpenAPI rules in `.claude/rules/server.md`).
- `MicroBarChart` is a module-level component in its own file under `analytics/`, reused by both
  tables; the view selector popup is its own component file. Keep `ToolAnalyticsView.tsx` and
  `AnalyticsControls.tsx` under the component-size threshold (split sections out if needed).
- The popup uses the existing `@/ui/popover` primitive and is fully keyboard-operable.
- Use `cn()` from `@/lib/cn` for conditional class names; table rows follow the existing
  Usage Ranking table styling.
- `npm run perf` (server) shows no regression above 20 % for the route. Because
  `server/perf-tests/scenarios.ts` has no scenario for `/analytics/tools`, a `repos:analytics-tools`
  perf scenario (90-day range, like its neighbours) is added and its baseline is taken on main before
  the change.

## Acceptance Criteria

- [ ] The view is labelled "Usage Ranking" everywhere it is listed; `av=tools` links and existing pins still open it.
- [ ] Usage Ranking shows a File categories table ranked by reads, with size in human-readable units.
- [ ] File categories counts include sub-agent reads and match the team / personal category config of the view.
- [ ] The Tools, MCP servers and File categories rows have an Activity micro chart with at most
      ~100 buckets and bars only in buckets where that row's value (calls / MCP calls / reads) is
      non-zero; the Tools charts change with the All / Main agent / Sub-agents toggle.
- [ ] The Reports tab lists the report as "Usage Ranking"; its PDF has a File categories section;
      old `tool-analytics` report links still open it.
- [ ] Changing the window, branches, users or tags filter changes the tables and charts accordingly.
- [ ] With no file reads in the window, the File categories empty state is shown.
- [ ] An older client still renders the view against the new server (new fields optional).
- [ ] The toolbar has one view selector button; the separate metric dropdowns are gone.
- [ ] The popup shows the four groups, views and their metrics; the filter narrows the tree;
      the explanation pane follows the highlighted item; every view and metric (including
      per-category file metrics) has a non-empty explanation and its controls list.
- [ ] Choosing a metric applies view and metric in one step; the choice survives a reload (`am`);
      an old link without `am` opens the default metric.
- [ ] The popup works with the keyboard only (open, move, expand, select, Esc).
- [ ] The contract registry rows of both `analytics/tools` (`server/test/contract/registry/f20-analytics.ts`)
      and `reports/tool-analytics` cover the new response fields.
- [ ] A step in the existing `tests/scenarios/view/golden-load.spec.ts` checks the new fields of
      `/analytics/tools` against the golden data.
- [ ] The scenarios that pick analytics views or rely on the "Tool Analytics" label
      (`tests/scenarios/tours/screen-registry.ts` — both the `tools` view and the `tool-analytics`
      report entries — and the tour specs using it) are updated to the selector and the new label;
      one tour step opens the popup, filters and picks a metric. The legacy
      `tests/e2e/reports-tab.spec.ts` report row gets the new title (label update only, no new spec).
- [ ] Client `bun run lint`, `bun run typecheck`, `bun run test`; server `npm run lint`,
      `npm run typecheck`, `npm run test`; root `npm run build` pass.
- [ ] `user-docs/analytics-reports.md` describes the view selector, lists Usage Ranking
      (tools, MCP servers, file categories, activity charts) in "Available views" and renames the
      report row in its reports table; the other "Tool Analytics" mentions
      (`site/pages/features.html`, `scripts/site/record-demo.mjs`) follow.
- [ ] No browser console errors on the Analytics tab.

## Open Questions

None.

## Common sense considerations

- No new analytics view; the additions go into the existing Tool Analytics view.
- The view is renamed "Usage Ranking", not "Harness Usage Analytics", to avoid clashing with the Harness Usage report.
- The view value `tools` stays, so URLs and pins need no migration.
- Nothing new in the session scope: Session Info and Usage already show file categories, Vision and MCP servers.
- No Vision table: the Vision view's Horizontal (ranking) layout already ranks sessions by images.
- Counts cover the session tree, like the rest of Usage Ranking.
- No Top N selector: category and server lists are short.
- Each micro chart plots its table's ranking metric, scaled to the row's own peak.
- The Tools Activity follows the agent toggle because the Tools table already does.
- The renamed report keeps its id and PDF prefix; only titles change. The PDF report gets no
  micro charts.
- Bucket size = max(1 h, window / 100 rounded up to whole hours); rects only for non-zero buckets.
- Columns are "Reads" and "Size (chars)", with tooltips on what is counted.
- Ties: by name ascending.
- Data comes from the `analytics/tools` endpoint, not the timeline payload, so all Usage Ranking numbers share one scope.
- The selector button stays where the View dropdown is today; the rest of the toolbar is unchanged.
- The chosen metric goes into the URL (`am`), optional and with a default, so old links still work.
- The popup filter reuses `nav-filter-match`; the All views page keeps its flat list.
- Checks are the canonical commands, a contract registry row and steps in existing scenarios.
- The shipped help is updated (offline-first).
- The report route returns `fileCategories` totals only; activity bucketing runs only for the view (`build({ activity })`).
- Both routes' JSDoc, the shared OpenAPI example and both contract rows cover the new fields.
- `activityBuckets.start` = request `startDate` as ISO 8601, not floored; partial last bucket allowed.
- A whole session tree goes to the bucket of its root session's start.
- Empty scope: `fileCategories: []`, `activityBuckets` still returned.
- File categories lists only categories with reads in scope, stored names as stored.
- Explanations are a required typed field; controls lists are derived from the toolbar predicates.
- Activity and file categories come from separate lean queries; `loadToolGroups` stays unchanged.
- `am` keeps a `cat:*` key until the category list has loaded; one default metric per view.
- Enter acts as a click; a matching group or view shows all its children.
- Activity bars appear only where the row's own value is non-zero.
