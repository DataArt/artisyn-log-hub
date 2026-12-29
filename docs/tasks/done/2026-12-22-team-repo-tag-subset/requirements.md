---
type: "Task"
title: "Team Repository Link Limited to Sessions by Tag"
description: "Allow/deny rules on a team-repository link, built from session-tag expressions (t1 and t2 or not t3), so a team sees only a subset of that repository's sessions."
---

# 2026-12-22: Team Repository Link Limited to Sessions by Tag

**Status:** done
**Archived:** 2026-12-29
**Priority:** medium
**Type:** feature
**Module(s):** server | client
**Owner:** denis.tsyplakov
**Created:** 2026-12-22
**Tracker:** GH-267 https://github.com/DataArt/artisyn-log-hub/issues/267

## Description

A team-repository link can be limited to a subset of the repository's sessions by session tag.

Use case: the same repository is run under the same account on a dev machine and on a test stand
(the stand runs and compares different versions on the same tasks); the dev sessions should belong
to one Log Hub team ("dev team") and the stand sessions to another ("stand team"). Today a team sees
a repository whole (`team_repositories` by `repo_url`). The goal is strict isolation between teams.

Known fragility: the tag is set per machine in `.claude/settings.local.json` (through
`OTEL_RESOURCE_ATTRIBUTES`), it can be missing (OTEL not reaching the server, untagged history) and
it can change mid-session.

Workaround available today: tag sessions with `env=dev` / `env=stand` and filter / group by tag
(`user-docs/otel-tab.md`, "Tagging sessions"). That separates the sessions in views, but not team
membership / visibility.

Context: session tags come from OTEL resource attributes (`session_tags`, `source='otel'`, see
`docs/knowledgebase/hook-installation.md` "Labelling sessions" and `otel-tabs.md`); team visibility
comes from `team_repositories` (by URL) and `teams.access_mode` (`docs/knowledgebase/db-tables.md`).
Team configs (`team_repo_config`, budgets keyed by repo URL) belong to the link.

## Functional Requirements

Classic allow / deny access rules on a team-repository link, with rule conditions built from
session tags.

- FR-1 (default policy): every team-repository link has a default policy:
  - **allow all** (the default, and the value of every existing link) — the team sees every session
    of the repository, except the sessions matched by a **deny** rule;
  - **deny all** — the team sees no session of the repository, except the sessions matched by an
    **allow** rule.
- FR-2 (rules): a link holds a list of rules. Under "allow all" the rules are deny rules; under
  "deny all" they are allow rules. A session is matched when any rule's condition is true for it.
  A link with no rules behaves exactly as today ("allow all") or shows nothing ("deny all").
- FR-3 (tag expression): a rule's condition is a boolean expression over session tags:
  - an atom is a tag test `key=value` (and `key=*` — the key is present with any value);
  - atoms combine with `and`, `or`, `not` and parentheses, standard precedence
    (`not` > `and` > `or`), e.g. `env=stand and variant=v2 or not team.name=payments`;
  - the expression is evaluated on the root session's tag set (sub-agents follow their root);
  - a session with several values of one key (tag changed mid-session) matches `key=value` for each
    of its values.
- FR-4 (constructor UI): the team owner / manager edits the policy and the rules in the team's
  repository settings with an expression constructor: pick key and value from the tags already seen
  in that repository or type them by hand, including a tag no session has yet, add terms with `and` / `or` / `not`, group them; the
  built expression is shown as text, and before saving the editor shows what the whole unsaved
  policy gives for the last 30 days: "N of M sessions will be visible, K of them untagged". Tag
  suggestions and the count ignore the link's current policy and rules, so owners and managers see
  tag values and counts of sessions hidden from the team.
- FR-5 (scope of effect): the rules apply to every team view of that repository — session list,
  analytics, reports, spend, OTEL / live views, team aggregates and anything else that reads the
  repository's sessions through the team. A member's own personal views of their own sessions are
  not affected.
- FR-6 (several teams): the same repository can be linked to several teams with different rules
  (e.g. dev team: deny all + allow `env=dev`; stand team: deny all + allow `env=stand`).
- FR-7 (visibility of the rule): the team's repository list shows that a link is filtered (policy +
  the expression text), so a member understands why sessions are missing.
- FR-8 (tag source — owner's decision, 2026-12-25): rules look only at OTEL session tags
  (`session_tags`, `source='otel'`); tags from any other source are ignored.
- FR-9 (stored assignment — owner's decision, 2026-12-25): a session's tags are write-only (they are
  only ever added, never changed or removed), so the session-to-team match is remembered rather than
  evaluated on every read: a table records which session matched a rule of which team's link and why
  (which tags matched). Only matched sessions get a row.
- FR-10 (re-evaluation — owner's decision, 2026-12-25): the match is re-evaluated whenever a new OTEL
  tag arrives for the session, so a session can both appear in a team and disappear from it; this is
  expected and is not shown specially. A cheap comparison (e.g. a hash of the session's tag set)
  skips the work when the tags have not changed.
- FR-11 (strict isolation — owner's decision, 2026-12-25): while a rule or policy change is being
  applied, the team sees only the sessions already checked under the new rules, for both default
  policies.
- FR-12 (reason — owner's decision, 2026-12-25, changed the same day after trying it): a "Team rule" tile
  next to Cost on the session's Summary tab shows only the expression that lets the session into the
  team it is opened in, only to that team's owner and managers. Other teams are never mentioned and the
  personal view has no tile. The API behind it still gives the reason, also for a hidden session.
  A click on the tile opens a dialog with all rules, which of them match and why, and the session's
  tags. Ten and more long rules must not break the tile, the dialog or the Repositories tab.
- FR-13 (machine-to-machine API — owner's decision, 2026-12-25): `/api/m2m/v1/teams/...` reads and
  changes a link's policy and rules.
- FR-14 (budgets — owner's decision, 2026-12-25): a budget on a filtered link counts only the
  sessions the team sees; saving a rule or policy recalculates the current period's spent amount.

![Session rules dialog: default policy, expression constructor, visible-session count (FR-1 to FR-4)](wireframes/session-rules-editor.svg)

![Session rules dialog: value suggestions and a refused incomplete rule (FR-4, AC-6)](wireframes/session-rules-editor-invalid.svg)

![Session rules dialog: a tag typed by hand that no session has yet (FR-4, AC-21)](wireframes/session-rules-editor-new-value.svg)

![Session Summary tab: the first idea, a banner with the reason; replaced by the "Team rule" tile (FR-12)](wireframes/session-summary-visibility-banner.svg)

![Team Repositories tab: policy and expression on filtered links, applying and failed states (FR-7, FR-11)](wireframes/team-repositories-filtered-links.svg)

## Acceptance Criteria

- [ ] AC-1 (FR-1): An existing link after migration is "allow all" with no rules and shows the same
      sessions as before the change.
- [ ] AC-2 (FR-1, FR-2): "Allow all" + deny `env=stand`: sessions tagged `env=stand` are absent from
      every team view; untagged and `env=dev` sessions are present.
- [ ] AC-3 (FR-1, FR-2): "Deny all" + allow `env=stand`: only sessions tagged `env=stand` are
      visible; untagged sessions are not.
- [ ] AC-4 (FR-3): `env=stand and variant=v2 or not team.name=payments` is parsed with `not` > `and`
      > `or` precedence, and a table of tag sets with the expected match result passes (algorithm
      doc + rows file).
- [ ] AC-5 (FR-3): a session that has both `env=dev` and `env=stand` matches both `env=dev` and
      `env=stand`.
- [ ] AC-6 (FR-4): the constructor offers the repository's known tag keys / values, shows the
      expression text and "N of M sessions will be visible, K of them untagged", and refuses an invalid expression with a
      message.
- [ ] AC-7 (FR-5): with a rule in place, the session list, analytics, reports, spend and OTEL views
      of the team all agree on the same set of sessions; the owner's personal views still show all
      their sessions.
- [ ] AC-8 (FR-6): one repository linked to the dev team (allow `env=dev`) and the stand team (allow
      `env=stand`) splits its tagged sessions between the teams.
- [ ] AC-9 (FR-7): a filtered link shows its policy and expression in the team's repository list.
- [ ] AC-10 (FR-8): a session whose matching tag comes only from a non-OTEL source is not matched by
      a rule on that tag.
- [ ] AC-11 (FR-9): for a session matched by a rule, the stored assignment names the session, the
      team and the tags that matched.
- [ ] AC-12 (FR-2, FR-9): after a rule or policy is changed and the recalculation finishes, sessions
      that existed before the change follow the new rules in every team view.
- [ ] AC-13 (FR-5): a member's own running session that the rules exclude from all of their teams is
      shown under "No team" in the Live view.
- [ ] AC-14 (FR-10): a session matched by `not env=stand` that later receives `env=stand` stops
      matching; a batch that leaves the tag set unchanged causes no re-evaluation.
- [ ] AC-15 (FR-11): during a recalculation, under either default policy, no team view shows a session
      not yet checked under the new rules.
- [ ] AC-16 (FR-12): the team's owner and managers see the "Team rule" tile on the Summary tab of a session
      opened in the team; a plain member gets the rule neither in the UI nor in the API.
- [ ] AC-17 (FR-13): policy and rules can be read and replaced through the machine-to-machine API, with
      the same validation as in the UI.
- [ ] AC-18 (FR-14): after a rule change is applied, the budget's spent amount for the current period
      equals the team's spend over the sessions it sees.
- [ ] AC-19 (FR-10, FR-11): "allow all" + deny `env=stand`: a user who already has `env=stand` sessions
      of the repository joins the team, and those sessions never appear in a team view.
- [ ] AC-20 (FR-5): a session linked to two repositories of one team, allowed by one link and denied by
      the other, is absent from the views and budget of the denying repository and counted once in
      team-wide views.
- [ ] AC-21 (FR-4, FR-10): "allow all" + deny `tag1=value1`, typed by hand and saved while no session
      has this tag: the first session that gets `tag1=value1` afterwards is absent from every team
      view as soon as the tag is stored, with no further action by the owner or manager.

## Common sense considerations

- A rule or policy change applies to all existing sessions of the link, not only to new ones.
- A session is evaluated when it is first linked to a repository with a filtered link; an OTEL batch
  that adds no new tag does no rule work.
- Recalculation after a rule change runs in background batches, resumes after a server restart and
  reads only `session_tags`, never transcripts or OTEL chunks.
- A newer rule save replaces a running recalculation, a failed one is retried, and the team's
  repository list shows the "applying rules" / "failed" state.
- An assignment is keyed by root session and team-repository link.
- In views and budgets of one repository only that repository's link decides; in team-wide views a
  session linked to several repositories of the team is counted once when at least one link allows it,
  and is attributed only to a repository whose link allows it.
- Every session whose repository URL equals the link's URL is evaluated, whether or not its owner is
  a team member, so a member joining the team needs no evaluation.
- Sessions that reach the link's URL through a repository URL merge or rewrite stay hidden from the
  team until they are evaluated.
- A checked session that matched no rule gets no row: the recalculation stores its progress per link,
  and the team sees no session that the progress has not reached yet.
- Links with "allow all" and no rules store no assignment rows and are read as today; the upgrade
  processes no existing sessions.
- The stored reason is the first matching rule plus the session's tags that this rule tests; for a
  match only through `not` the tag list is empty. A session without a row is there or not because of
  the default policy, and the reason says so.
- Assignment rows are deleted with the link and with the session, including soft-delete and
  retention purge.
- The policy and rules live in their own column and table attached to `team_repositories`, not in
  `team_repo_config`, because older clients overwrite that blob as a whole.
- The expression text is the stored original of a rule; the constructor is built from it.
- API, replace: `PUT /api/v1/teams/:teamId/repositories/:linkId/session-rules` (owner / manager only),
  body `{ defaultPolicy: 'allow' | 'deny', rules: { expression: string }[] }`, 200 with the saved
  value, 400 `{ message, ruleIndex, position }` for an invalid expression.
- API, preview of unsaved rules: `POST .../session-rules/preview` (owner / manager only), same body,
  returns `{ total, visible, visibleUntagged }`.
- API, tag suggestions: `GET .../session-rules/tag-values` (owner / manager only), returns the values
  of each key with session counts.
- API, repository list: each item gains `sessionRules: { defaultPolicy, rules: { id, expression }[],
  status: 'applied' | 'applying' | 'failed' }`, readable by every member; `recomputePending` keeps its
  meaning.
- Machine-to-machine API: `GET` / `PUT /api/m2m/v1/teams/:teamId/repositories/:id/session-rules` with
  the same body and the same `sessionRules` answer, action ids `session-rules.read` and
  `session-rules.update`.
- The visible-session count covers a fixed last 30 days, because the repository settings have no
  period selector.
- The constructor suggests only OTEL tags; with no OTEL tags or no uploaded data it shows a hint and
  free text still works.
- Free text means typing a key or a value, not the whole expression.
- A key or value not seen in the repository yet is marked "not seen yet" as a hint; it is not an error
  and does not block saving.
- A new tag and the session's re-evaluation are committed together, so no team view shows the session
  by its old result once the tag is stored; until its first tag arrives a session is untagged and
  follows the default policy.
- The Summary tile is absent when the current team does not limit the repository; it reads "Allow all"
  when the policy, not a rule, lets the session in.
- The API gives no access to hidden sessions: a hidden session of another member still answers 404,
  so "hidden" is seen only by a viewer who can open the session outside that team.
- API, reason: a session route returns, for the links the caller owns or manages, `{ teamId, teamName,
  repoUrl, visible, reason: 'rule' | 'default-policy' | 'not-checked-yet', expression, matchedTags }[]`; it is
  an empty list for everyone else.
- A key or value with characters outside letters, digits and `. _ - / :`, or equal to a keyword or
  `*`, is written in double quotes with backslash escapes.
- Keys and values are compared exactly and case-sensitively, like the existing tag filter; `and`,
  `or`, `not` are accepted in any letter case.
- The rules also cover sessions and raw logs opened by direct link with the team selected (404 when
  hidden), session export (statistics and ZIP), tool monitoring, tag / branch / attribute value
  lists, secret audit and the session count in the team's repository list.
- Team spend totals exclude the cost of hidden sessions, as FR-5 and AC-7 already require.
- In team views an excluded session is hidden from its owner too; in the Live view the owner's own
  excluded session appears under "No team".
- Untagged sessions follow the default policy; the constructor has no "untagged" condition.
- Team configs stay on the link.
- Budget notices already sent and budget events already recorded stay as history.
- Older hooks and installs without OTEL produce no tags, so their sessions follow the default policy.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->
- Original request and the owner's first reaction: [notes.md](notes.md).
