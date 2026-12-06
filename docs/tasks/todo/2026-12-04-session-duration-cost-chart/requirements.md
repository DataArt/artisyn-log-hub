---
type: "Task"
title: "Analytics: Session Duration vs Cost Chart and Per-User Grouping on All Charts"
description: "Add an analytics chart relating session duration to tokens/cost to spot long-but-cheap sessions, and make every analytics chart groupable by user to compare users and find anomalies."
---

# 2026-12-04: Analytics: Session Duration vs Cost Chart and Per-User Grouping on All Charts

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** client | server
**Owner:** denis.tsyplakov
**Created:** 2026-12-04
**Tracker:** GH-198 https://github.com/DataArt/artisyn-log-hub/issues/198

## Description

Raw idea (verbatim, in Russian):

> в аналитике график показывающий отношение времении сесии и расхода токенов/стоимости
>
> задач находить сесии которые длинные но трятат мало денег т.е там скорее длинные вызовы инструментов и значит можно что-то улучшить
>
> также проверь что на ВСЕХ графиках в аналитике я могу сгруппировать по пользователям и посмотреть результат - зачем надо я хочу видеть как разные пользователь друг к другу относятся по данным и искать тех к кого аномалия

In English: add a chart to Analytics that shows how session duration relates to token usage / cost.
Its goal is to find sessions that run long but spend little money — those most likely spend their
time in long tool calls (waiting on builds, tests, slow commands), which is a signal that the
workflow can be improved.

Also verify that **every** chart in Analytics can be grouped by user, so the user can compare users
against each other on the same data and spot users whose numbers are anomalous.

## Functional Requirements

- FR-1: The Analytics page has a chart that plots sessions by duration against their spend, with a
  switch between token usage and cost as the spend measure.
- FR-2: The chart makes long-but-cheap sessions easy to find (they stand out from the bulk of
  sessions, e.g. sessions with a low cost per unit of duration).
- FR-3: From a session on that chart the user can open that session's log to see where the time
  went.
- FR-4: The new chart respects the same analytics filters/controls (period, repository scope, etc.)
  as the other analytics charts.
- FR-5: Audit every existing Analytics chart for a "group by user" option; every chart that lacks
  it gets one, so its data can be split per user.
- FR-6: The new duration-vs-spend chart can also be grouped/coloured by user.

## Acceptance Criteria

- [ ] AC-1 (FR-1): Analytics shows a duration-vs-spend chart; switching between tokens and cost
      redraws it with the chosen measure.
- [ ] AC-2 (FR-2): With a fixture containing one long session with a tiny cost among normal
      sessions, that session is visibly separated / highlighted as long-but-cheap.
- [ ] AC-3 (FR-3): Clicking that session on the chart navigates to its session log.
- [ ] AC-4 (FR-4): Changing the analytics period / scope changes the set of sessions on the chart.
- [ ] AC-5 (FR-5): A list of all Analytics charts with their group-by-user status is recorded in
      this task's notes, and every chart on it offers a working group-by-user option.
- [ ] AC-6 (FR-6): Grouping the new chart by user shows each user's sessions distinguishably.

## Notes

<!-- Append timestamped notes here as work progresses -->
