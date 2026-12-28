---
type: "Algorithm"
title: "Analytics view selector filter"
description: "Which groups, views and metrics of the Analytics view selector stay visible, are opened and get the highlight for a filter text; a matching group or view shows everything below it."
tags: [algorithm, analytics, filter]
generated: { by: "claude-code", at: "2026-12-28T16:00:00+04:00" }
reviewed: no
reviewer: none
---

# Analytics view selector filter

## Purpose

The view selector of the Analytics tab is a tree: groups, their views, and the metrics of a view.
Its filter field narrows the tree by label, synonyms and description. It uses the word rules of the
[All views map](nav-filter-match.md), but there only leaves can match. Here a group or a view can
match by itself, and then everything below it is shown, so that "files" also lists the metrics of
Files & Tools.

## Code

- Implementation: `client/src/viewer/pages/repository/analytics/view-tree-filter.ts`
  (`filterViewTree`), with `queryWords` and `fieldMatches` from
  `client/src/viewer/pages/map/nav-tree.ts`.
- Caller (not part of the rule): the view selector popup.
- Twins: none.
- Test: `client/src/viewer/pages/repository/analytics/view-tree-filter.algo.test.ts`.

## Input and output

- `tree` is a list of nodes `{id, label, description, synonyms, children?}`.
- `query` is the filter text.
- The output is `{visible, expanded, firstMatch}`: the set of node ids to show, the set of node ids
  to open, and the id of the node to highlight or `null`.

## Rules

1. **Words.** The query is split into words, and a word matches a field, by rules 1–3 of
   [nav-filter-match](nav-filter-match.md): lower case, split on whitespace, prefix of a field word,
   or any place in the field from 3 characters on.
2. **Node match.** A node of any level matches when every word matches at least one of its own
   fields: the label, a synonym or the description. The fields of its parent or children do not help.
3. **Visible.** A node is visible when it matches, when any node above it matches, or when any node
   below it is visible.
4. **Expanded.** Every node with at least one visible child is expanded.
5. **First match.** `firstMatch` is the first node that matches by itself (rule 2) in depth-first
   order, a parent before its children. With no match it is `null`.
6. **Empty query.** A query without words shows everything: all nodes are visible, `expanded` is
   empty (the filter opens nothing) and `firstMatch` is `null`.

## Worked examples

Rows: `docs/algorithm-examples/view-selector-filter.json`. All rows use one small tree:

- `code` "Code changes"
  - `files` "Files & Tools" (files, tools) "Edits and lines changed per session"
    - `files/edits` "Edit/write calls"
    - `files/lines` "Lines changed"
  - `productivity` "Productivity" "Efficiency per autonomous hour"
    - `productivity/perHour` "Lines per hour"
    - `productivity/perLine` "Cost per line" "Model cost spent per line of code"
- `activity` "Activity"
  - `log` "Log Lines" (volume) "Number of records in the session log"

"cost line" matches only the metric `productivity/perLine`. Its parents `productivity` and `code`
are visible and expanded because of it; its sibling "Lines per hour" is hidden.

## Edge cases

- A matching view shows metrics that do not match themselves: VS-02 ("tools").
- A matching group shows and opens its whole branch: VS-03 ("code changes").
- A match on two levels: the parent is the first match, VS-04 ("lines").
- Words spread over a parent and its child do not match: VS-05 ("productivity cost").
- A 2-character word matches only as a prefix: VS-06 ("og").
- No match: VS-05, VS-06. Empty and whitespace-only queries: VS-07, VS-08.
