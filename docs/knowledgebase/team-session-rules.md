---
type: "Architecture Guide"
title: "Team session rules (repository link limited by tags)"
description: "How a team's repository link shows only a part of the repository's sessions: the policy and rules, the shared read filter and how a new team read must use it, the evaluation on write, the lock order, the recalculation queue with its cursor, startup URL merges, the routes and the client files."
tags:
  - teams
  - access-control
  - tags
  - background-jobs
generated: { by: "claude-code", at: "2026-12-25T15:30:00+04:00" }
---

# Team session rules

A team's link to a repository (`team_repositories` row) can hide a part of the repository's sessions
from the team. The link has a **default policy** and a list of **rules**; a rule is an expression
over the session's OTEL tags, for example `env=stand and not team.name=payments`.

| Policy | A session that matches a rule | A session that matches none (untagged ones too) |
|---|---|---|
| `allow` (default) | hidden | visible |
| `deny` | visible | hidden |

- A link is **filtered** when its policy is `deny` or it has at least one rule. A link with `allow` and
  no rules behaves, and is queried, as before the feature.
- The rules apply to the whole session tree and are checked on its **root**. They apply to every member
  in the team's views, the team owner and the session's own owner included. The personal view (no
  `teamId`) never applies them.
- They come on top of the access mode: a session must pass both
  ([authorization-and-authentificaiton.md](authorization-and-authentificaiton.md) § "Team visibility
  and restricted access").
- Only `source = 'otel'` tags count, not the old labels of the hook (`source = 'config'`). A tag that
  was dropped by the limit of 500 pairs per session is not stored, so it cannot match.

The expression language is an algorithm doc of its own:
[algorithms/session-tag-rules.md](algorithms/session-tag-rules.md) (`@loghub/session-rules`). User
doc: `user-docs/session-rules.md`.

## Tables (migration 0119)

| Table | Content |
|---|---|
| `team_repositories.session_policy` | `allow` or `deny` |
| `team_repository_session_rules` | The rules of a link: `position`, `expression` as typed. A save replaces all rows, so rules get new ids |
| `team_repository_session_matches` | Derived: one row per (link, root) that matches a rule, with the first matching rule and the tags that made it match. The policy is not part of it |
| `team_session_rules_queue` | One row per link whose existing sessions are being checked. No row = the rules are applied |

All of them cascade with the link. Match rows also cascade with the session; the soft delete and the
retention purge remove them explicitly (`purgeSessionChildData`).

## Read filter

`linkHidesRootSql(linkId, rootId)` (`server/src/logs/session-rules/session-rules.sql.ts`) is the only
definition of "hidden". It reads the policy, the cursor and the match live:

1. a root **above the cursor** of the link's queue row is hidden, because it is not checked yet;
2. otherwise it is hidden when `match exists` equals `policy = 'allow'`.

The fragments in `server/src/logs/team-member-repos.sql.ts` build on it:

| Fragment | Use |
|---|---|
| `teamSessionFilterSql(scope, { logsAlias, rootId, repoId })` | The row filter of a team read for a hand-written `WHERE`: access mode and session rules together |
| `teamSessionCondition(…)` | The same as a bare condition, `undefined` when there is nothing to filter |
| `teamSessionRulesCondition(scope, { rootId, repoId })` | Only the rules, for a read that must ignore the access mode |
| `UNFILTERED_ROWS` | The scope of a personal route whose repository check already limits the rows |

`TeamScope.filteredLinkIds` (from `resolveTeamScope`, loaded by `loadFilteredLinkIds`) lists the team's
filtered links. When it is empty no rules SQL is emitted, so other teams pay nothing.

### Adding a team read

1. Take the scope from `resolveTeamScope` and use `teamSessionFilterSql`. Never write a predicate on
   `visibleUserIds` by hand: it would skip the rules. The columns are required arguments, so a read
   without them does not compile.
2. `rootId` must be the **root's** `sessions.id`. `logs.session_id` of an `artisyn` log is one. For a
   sub-agent go up with `topAncestorIdsSql` first: a sub-agent has no match row, so under `deny` it
   would always be hidden, and under `allow` always shown.
3. `repoId` is the repository row through which the read reached the root, normally
   `log_repositories.repo_id`. A session in two repositories of a team is checked per link: one link can
   hide it while the other shows it.
4. A read that picks **one repository per session** (`DISTINCT ON`, `MIN(repo_id)`) filters before the
   pick. Otherwise the pick can land on the link that hides the session, and it is lost.
5. A read of one session checks the rules **before** any "it is my own session" shortcut
   (`assertSessionVisible`, `resolveSessionLogsAccess`). A hidden session answers like an unknown one.
6. A read without a `TeamScope` loads `loadFilteredLinkIds(db, teamId)` (budgets, team secrets) or uses
   `linkHidesRootSql` on the link it joins (Live, the `others` count of the secret audit, the
   `sessionCount` of the team's repository list).
7. Add the view to `expectTeamSees` in `tests/scenarios/auth/s-team-05.spec.ts`, which compares all team
   views of a repository.

Reads that show no session stay unfiltered: the team-scoped rows of `session_file_stats` /
`session_cause_stats` are stored for every session and read only for session ids that a filtered query
selected. Admin screens are not team views.

## Evaluation on write

Rules are evaluated in Node by the package, never in SQL
(`server/src/logs/session-rules/session-rules-writer.ts`). `evaluateRootSessionRules(tx, rootId)`
replaces the match rows of one root for all filtered links of its repositories' URLs, of any team, also
when the uploader is not a member (they may join later). It runs in the transaction of the change:

- after `upsertOtelTags` inserted at least one tag (realtime, chunk projection, tag-only upgrade);
- as the last step of an upload or an import that added a `log_repositories` row.

A match commits together with the tags it comes from. Until the first tags of a new session arrive it is
an untagged one: visible under `allow`, hidden under `deny`.

A stored rule that cannot be parsed fails closed (`matchLinkRules`): under `allow` it matches every
session, under `deny` none, and a warning is logged.

### Lock order

The same for every writer, **after** all locks the caller already holds (for the OTEL writers after
`otel_session_state`, see [otel-tabs.md](otel-tabs.md) § "Cursor, lock order and isolation"):

1. the advisory transaction lock `session-rules:<rootId>`;
2. the `team_repositories` rows of the root's URLs, in id order, `FOR SHARE`, unfiltered ones too.

- Each writer evaluates after its own insert, so the second of two concurrent writers sees both changes.
- A rule save, a recalculation batch and a URL merge take the link rows `FOR UPDATE` (several of them in
  id order), so no match is written from rules that were just replaced.
- The rules and tags are read by statements **after** the lock: the locking statement may have waited,
  and its snapshot is older than the wait.

## Recalculation queue

A changed rule list must be checked against the existing sessions. `TeamSessionRulesService.save`
stores the policy and the rules and, in the same transaction:

- equal policy and rules: changes nothing and enqueues nothing;
- a list with rules: writes the queue row with `cursor_session_id = 0` and a higher `rules_version`;
- no rules left: deletes the queue row, because the policy alone decides.

From that commit on the team sees no session that the new rules were not checked against: the view
starts empty and fills up as the cursor moves. Only this link is affected.

`TeamSessionRulesQueueService` drains the queue. It follows `TeamRepoRecomputeService`, plus a cursor:

- One unit of work is a batch of 500 roots in ascending id order, in one transaction, admitted by
  `RebuildGovernor` ([algorithms/rebuild-load-governor.md](algorithms/rebuild-load-governor.md)). The
  matches and the new cursor commit together. The last batch deletes the queue row.
- A row is claimed with `FOR UPDATE SKIP LOCKED` for one batch. `next_attempt_at` is also the end of
  the claim (60 s), so the work of a crashed worker goes on.
- A batch locks the link row first and only then reads the cursor and the rules. It never carries them
  over in memory; a claim with an older `rules_version` does nothing.
- After 3 failures in a row the row is `failed` and is retried every 5 minutes, from its cursor,
  until a batch succeeds. Sessions above the cursor stay hidden meanwhile.
- A drain starts right after the commit of a save and on an interval, for restarts and retries.
  `TEAM_REPO_RECOMPUTE_INTERVAL_MS` (default 5000) and `TEAM_REPO_RECOMPUTE_INLINE` (contract stand)
  govern this queue together with `team_repo_recompute_queue`.

`status` in the API: no queue row = `applied`, `failed` = `failed`, everything else = `applying`.

Budgets need no job of their own, because spend is computed when it is read. While a link is being
recalculated the team's spend is lower for a while; a notice that was already raised stays.

## Startup URL merges

`RepoBackfillService` moves sessions between URLs without an ingest ([repo-identity.md](repo-identity.md)).
`session-rules-url-move.ts` runs in the same transaction. When a team links both the old and the new URL,
the receiving link must not show what the old one hid (`mergeLinkRules`):

| Old link | Receiving link | Receiving link afterwards |
|---|---|---|
| unfiltered, or the same rules | any | keeps its rules |
| filtered | unfiltered | takes over the rules of the old link |
| filtered | filtered differently | "deny all" without rules, with a warning in the log, until a manager edits it |

Then every link with rules of the affected URLs, of any team, is recalculated from its first session.

## Routes

Shapes are in `team-session-rules.service.ts`; guards and answers in
[server-endpoint-map.md](server-endpoint-map.md) § "Teams".

| Route | Who |
|---|---|
| `GET /api/v1/teams/:teamId/repositories` (field `sessionRules`) | every member |
| `PUT /api/v1/teams/:teamId/repositories/:linkId/session-rules` | owner, managers |
| `POST …/session-rules/preview`, `GET …/session-rules/tag-values` | owner, managers |
| `GET /api/v1/repositories/:repoId/sessions/:sessionId/team-visibility` | whoever can open the session; entries only for teams the caller owns or manages |
| `GET` / `PUT /api/m2m/v1/teams/:teamId/repositories/:id/session-rules` | M2M token |

- `preview` counts the last 30 days' sessions of all current members with the unsaved rules, by the same
  evaluator. Its total is the session list's, without sessions that have no prompt; the `sessionCount`
  of the repository list includes those.
- `tag-values` ignores the saved rules, so a manager also finds the tags of hidden sessions.

## Client

- `client/src/viewer/pages/teams/tabs/`: `TeamRepositoriesTab.tsx` (polls while rules are applied),
  `SessionRulesSummary.tsx` (policy, expressions, status), `session-rules/` (the "Edit rules" dialog;
  `rule-draft.ts` holds the edited tree and the hints about tags that are not seen yet or never stored).
- `client/src/viewer/pages/repository/session-log/summary/SummaryTeamRuleTile.tsx`: the "Team rule" tile of
  the Summary tab, with the expression that lets the session into the team it is opened in. The route
  answers for every team the viewer manages; the tile keeps only the current one, and there is none in
  the personal view. A click opens `TeamRuleDialog.tsx`: all rules, matched ones first, with the
  conditions that hold marked, and the session's OTEL tags. A link can have 200 rules of 10,000
  characters, so every place that shows them is clamped or scrolls.
- The list does not show `recomputePending` (the statistics of a newly linked repository): that job can
  take minutes and changes nothing in the list.
- A server without the feature sends no `sessionRules`; the client then shows "All sessions".

## Compatibility

All API changes are additive, and the hook is not involved. An older server on the upgraded schema runs
but does not apply the rules, so roll out forward only.

## Tests

Algorithm rows `session-tag-rules`; contract rows in `f12-team-repos`, `f17-sessions`, `f28-m2m-settings`;
scenarios S-TEAM-05 (all team views), S-OTEL-01 (new tags, Live), S-BUDG-01 (spend), S-M2M-01, S-SLIFE-07
(deletion). Tags in a scenario must arrive through OTEL chunks: a direct database seed skips the evaluation.
