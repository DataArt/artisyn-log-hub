---
type: "Research Notes"
title: "Team Read Sites That Need the Session-Rules Filter"
description: "Every server read that shows a team sessions of a linked repository, how it filters today, and the reads that stay unchanged."
---

# Team read sites that need the session-rules filter

Found on 2026-12-25 by grep over `server/src` for the shared visibility fragments and for raw
`team_repositories` SQL. The names are the anchors; line numbers are left out on purpose.

## Through a shared fragment

| Fragment | Used by |
|---|---|
| `teamLogsCondition` / `teamLogsFilterSql` (`logs/team-member-repos.sql.ts`) | `RepositoriesService.buildSessionListConditions` (session list, branches), session `contexts`; `teamScopeUserFilterSql` in `repositories.controller.ts` (attribution values, tag values, summary, change-surface analytics and the other raw-SQL routes there) |
| `scopedUserFilterSql` (`logs/analytics/scoped-sessions.sql.ts`) | `loadScopedRootSessions` (active sessions, Claude versions, productivity, tokens, tools, harness usage, OKF usage, change-surface aggregate); the reports executive summary, cache-read ratio, attribution breakdown, attribution usage; `scopedTreeCtes` in `tool-usage-read.sql.ts` (tool monitoring and per-repository OTEL) and its second hand-written use; `otelTeamRootsCtes` (team OTEL) |

## Hand-written visibility

- `repositories.controller.ts`: timeline (`timelineScope`) and work time (`workTimeScope`).
- `change-surface.service.ts`, `okf-usage.service.ts`, `session-effort.service.ts`: one session each,
  by `visibleUserIds`.
- `RepositoriesService`: `isSessionSharedInTeam` (used by `assertSessionVisible`), `isSessionInView`,
  the export statistics; `repository-export-import.service.ts`: the ZIP export.
- `session-logs-access.ts` `resolveSessionLogsAccess`: raw logs, delta, parts. The owner of a session
  passes its owner check early, so the rules check must come before it when a team is selected.
- `tool-monitoring.controller.ts`: the detail of one call.
- `budgets/spend-read.sql.ts`: `resolveScopeRows` + `loadPeriodTrees` (`DISTINCT ON` a repository per
  root: filter before the pick) and the tag slices built from those trees.
- `otel-facts-read.sql.ts`: `teamRepoIdsCte` users, incl. the primary-repository pick (filter before it).
- `otel-live-read.sql.ts` `loadOtelLivePlacements`: `team_placed` and `noteam_placed`.
- `secrets/secret-audit.sql.ts` `teamTreeCte`; `secret-audit.service.ts` `othersByFingerprint` (counts a
  teammate's session through a shared team; no team is selected there, so the filter goes by the
  shared team's link).
- `TeamsService.getTeamRepositories`: `sessionCount`.

## Stay unchanged

- `session_file_stats` / `session_cause_stats`: stored per team for every session of the URL, and read
  only for session ids already selected by a filtered query (timeline, cache-read ratio). The turn-end
  cost advisor reads them for the caller's own running session, which is not a team view.
- `recomputeTeamScope`, secret-scan invalidation and team-pattern lookup, tool-monitor configuration
  and wrap status, team configs: they work on links or members, and show no session.
- The admin repository and team screens: not team views.

## Writers that can change a session's match

- Tags: only `upsertOtelTags` writes `source = 'otel'` rows (realtime, chunk projection, tag-only
  upgrade), always under the root's `otel_session_state` lock. It returns the number of inserted rows.
- Links: the two `log_repositories` inserts in `logs.service.ts` (upload, ZIP import), under the
  `session-owner:` advisory lock; neither transaction locks `otel_session_state`.
- URLs: `repo-backfill.service.ts` (`mergeRepoInto`, `migrateLocalRepoIdentities`,
  `backfillTeamRepoUrls`).
- Deletion: `SessionsService.purgeSessionChildData`.

## Error answers

`HttpExceptionFilter` copies only a fixed set of extra fields (`field`, `code`, `results`, …) into an
error answer, so `ruleIndex` and `position` reach neither v1 nor M2M callers until it lets them pass.
