---
type: "Research"
title: "Plan-time checks — Usage Ranking and tree view selector"
description: "What was checked in the code during planning (2026-12-28) and the decision each check led to."
---

# Plan-time checks

Each item: what was checked → what the plan decides.

1. **Root start time.** `sessions` has no `start_time`; the root start is `logs.start_time`, which
   Phase A (`loadScopedRootSessions`) already returns as `ScopedRootSession.startTime`. A join to
   `logs` per root could duplicate rows (several artisyn logs / repo links).
   → The service computes each root's bucket index in TypeScript from Phase A and passes
   `(root id, bucket)` pairs to SQL as two array literals, using the same literal pattern as
   `sessionIdsArray` (`'{1,2,3}'::bigint[]`, `'{0,0,5}'::int[]`) and `unnest(...)`. SQL still groups
   by bucket, so the result size is bounded by buckets × tools / categories, not by roots.

2. **Inclusive end.** Phase A keeps `start_time <= endDate`. With an exactly divisible window
   (30 days / 8 h = 90) a root at `endDate` gets index 90 = `count`.
   → The index is clamped to `count − 1`.

3. **Empty or inverted window.** `parseAnalyticsQuery` does not reject `endDate <= startDate`;
   the formula gives `count` ≤ 0.
   → `count = max(1, ceil(window / bucketMs))`; no new 400 (a new rejection would break callers
   that send such a range today). Phase A returns no roots for an inverted window anyway.

4. **Bucket axes** (formula run with node, research/findings-1.md): 1 d → 1 h × 24; 1 w → 2 h × 84;
   2 w and the golden range → 4 h × 84; 30 d and the contract `MONTH` → 8 h × 90;
   90 d (perf) → 22 h × 99; 365 d → 88 h × 100.

5. **Popup filter vs nav-filter-match.** `matchNavFilter` rule 7: containers are never matched,
   only leaves. The popup needs "a matching group or view shows all its children".
   → A new pure tree filter for the popup, with its own algorithm doc and rows file, reusing the
   word rules by exporting `fieldMatches` from `nav-tree.ts`. `nav-filter-match` itself and the
   All views map stay unchanged.

6. **Category list in the popup.** `RepositoryAnalytics` runs the timeline query for every view
   (`enabled: startDate != null`), so `buildFilesMetrics` categories are available while any view
   is open. → No extra fetch.

7. **Per-view "current metric".** `RepositoryTeamWideTabs` renders
   `<RepositoryAnalytics key={av}>`, so local metric state dies on every view change.
   → The per-view metric memory lives above that key, in the repository view state hook that
   already writes `av`, for the page session only.

8. **Golden data.** `tests/golden/repo-gold.expected.json` has no file-category or activity
   literals. → The golden step checks internal consistency (bucket axis for the golden range =
   4 h × 84 starting at the range start; Σ activity = calls per tool / server; `tools[]` activity =
   main + sub; file category totals = Σ their activity) instead of adding new literals and
   `check-arithmetic.mjs` derivations. Exact values are pinned by the contract rows.

9. **Contract F21.** `F21-tool-analytics` uses `sameExpectedAs: 'F20-tools'`, which compares
   whole answers and fails once the report omits `activity` / `activityBuckets`.
   → F21 gets its own read; F20 gets extra cases for `fileCategories` and activity (one read per
   case).

10. **Legacy `@core` e2e.** `tests/e2e/repo-file-categories.spec.ts` opens the Files metric via
    the last combobox, which disappears. → Locator update to the new selector (edit only, no new
    spec), like the label update in `tests/e2e/reports-tab.spec.ts`.

11. **Public API version.** `docs/knowledgebase/public-api.md`: additions raise the minor of
    `API_INFO.version`. → `1.0` → `1.1`.

12. **Files metric default.** `FilesBarChart` falls back to `filesEditedWritten` while
    `RepositoryAnalytics` defaults to `linesChanged`. → One default per view
    (`linesChanged`), used by both.

13. **Query cost on real data.** PoC
    [docs/pocs/2026-12-28-1320-usage-ranking-query-timing](../../../../pocs/2026-12-28-1320-usage-ranking-query-timing/README.md):
    tool activity ~16 ms, file categories ~10 ms (personal and team) on the largest repository of
    a real installation, against ~1 060 ms of the existing `loadToolGroups` (its jsonb histogram /
    by-source unfolds take ~920 ms of that). → No denormalisation, no new table; the queries ship
    as planned. Speeding up `loadToolGroups` is a separate, pre-existing issue.
