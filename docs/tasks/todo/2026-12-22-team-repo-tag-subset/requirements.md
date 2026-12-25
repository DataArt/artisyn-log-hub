---
type: "Task"
title: "Team Repository Link Limited to Sessions by Tag"
description: "Allow/deny rules on a team-repository link, built from session-tag expressions (t1 and t2 or not t3), so a team sees only a subset of that repository's sessions."
---

# 2026-12-22: Team Repository Link Limited to Sessions by Tag

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** server | client
**Owner:** denis.tsyplakov
**Created:** 2026-12-22
**Tracker:** GH-267 https://github.com/DataArt/artisyn-log-hub/issues/267

## Description

Raw idea (from a colleague's request):

Team repository link limited to a subset of sessions by session tag. Use case: the same
repository is run under the same account on a dev machine and on a test stand (the stand runs and
compares different versions on the same tasks). They want the dev sessions to belong to one Log Hub
team ("dev team") and the stand sessions to another team ("stand team"). Today a team sees a
repository whole (`team_repositories` by `repo_url`); there is no way to put only a subset of a
repo's sessions into a team. Idea: a team-repo link may carry a session tag selector (`key=value`
from `OTEL_RESOURCE_ATTRIBUTES` session tags, e.g. `env=stand`), so the team sees only the matching
sessions of that repository.

Owner's concern: sounds interesting but fragile (the tag is set per machine in
`.claude/settings.local.json`, sessions without the tag, a tag that changes mid-session, OTEL not
reaching the server, untagged history) — needs a short discussion with the requester before design.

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
  in that repository (free text also allowed), add terms with `and` / `or` / `not`, group them; the
  built expression is shown as text, and the editor shows how many sessions of the current period
  it matches before saving.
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
  evaluated on every read: a table records which session belongs to which team and why (which tags
  matched).

![Session rules dialog: default policy, expression constructor, matched-session count (FR-1 to FR-4)](wireframes/session-rules-editor.svg)

![Session rules dialog: value suggestions and a refused incomplete rule (FR-4, AC-6)](wireframes/session-rules-editor-invalid.svg)

![Team Repositories tab: policy and expression on filtered links (FR-7)](wireframes/team-repositories-filtered-links.svg)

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
      expression text and the matched-session count, and refuses an invalid expression with a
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

## Open Questions

- Is this worth building, or is the tag filter enough? Discuss with the requester first (owner's
  note: "interesting but fragile").
- Untagged sessions (OTEL not delivered, tag not yet set, history before tagging) follow the default
  policy (visible under "allow all", hidden under "deny all"). Is an explicit "untagged" atom
  needed in the constructor?
- Tags can arrive after the session is first seen (OTEL re-read): a session may appear in / vanish
  from a team view later. Acceptable, or shown somehow?
- Does a rule also hide the session's cost from team totals (spend, budgets), or only the session
  rows?
- Do team-level configs, budgets and recompute stay per link, and how does a budget keyed by
  repo URL apply to a tag-scoped link?
- Backward compatibility: older hooks / installs without OTEL produce no tags.
- Is a session's stored team assignment decided once and then kept, or re-evaluated whenever a new
  OTEL tag arrives for the session, so that it can be both added to a team and removed from it (e.g.
  a session matched by `not env=stand` that later receives `env=stand`)?
- Should a session be evaluated only when it is first linked to a repository that has a filtered
  team link and when an OTEL batch actually adds a new tag, with no rule work for any other batch?
- When a manager changes the default policy or the rules, does the change apply to all existing
  sessions of the link or only to sessions that arrive later?
- While existing sessions are being recalculated after a rule change, what does the team see: the
  previous complete result until the new one is ready (then switched in one step), or only the
  sessions already evaluated under the new rules?
- If a recalculation fails, or a second rule change is saved while one is running, should the newer
  save replace the running recalculation, a failed one be retried, and the team's repository list
  show the "applying rules" / "failed" state?
- Should recalculation after a rule change run in the background in batches, resume after a server
  restart, and read only the stored session tags (never transcripts or OTEL data)?
- Is the stored assignment kept per session and team-repository link, rather than per session and
  team, and is a session that reaches one team through several linked repositories visible when at
  least one of those links allows it?
- Which sessions get a stored assignment row: every session of a filtered link (with the result
  "visible" or "hidden"), or only the sessions matched by a rule?
- Should links with "allow all" and no rules store no assignment rows and be read exactly as today,
  so that the upgrade needs no processing of existing sessions?
- What should be stored as the reason when no tag matched: a session visible or hidden by the default
  policy, or matched only through `not` (the tag is absent)?
- For a session matched by a rule, including a deny rule, is it enough to store the first matching
  rule and only the tags that the rule tests, rather than all matching rules or the session's full
  tag set?
- Should the reason a session is in or out of a team be shown in the UI or returned by the API, and
  to whom, or is it kept only for diagnosis?
- Should assignment rows be deleted together with the team-repository link and with the session
  (including soft-deleted and expired sessions)?
- Where should the policy and rules be stored: in their own column and table attached to
  `team_repositories`, or in the existing `team_repo_config` settings, which older clients overwrite
  as a whole?
- Which form of a rule is the stored original: the expression text, or a structured tree from which
  the text is generated?
- Which API routes should the feature have: is one route that replaces a link's policy and rules
  (owner / manager only, 400 with a message for an invalid expression), one preview route for unsaved
  rules, and new policy and rules fields in the team's repository list (readable by every member)
  enough?
- Should the machine-to-machine API (`/api/m2m/v1/teams/...`), which already manages other link
  settings, also read and change the rules, or is that out of scope?
- Which period should the matched-session count in the rule editor cover, given that the team's
  repository settings have no period selector: a fixed last 30 days, or a period the manager picks?
- What should the count in the rule editor show: how many sessions the rules match, or how many of
  the total the team will see under the whole unsaved policy (e.g. "N of M sessions will be visible,
  K of them untagged")?
- Should tag suggestions and the count in the rule editor ignore the link's current policy and rules,
  which means owners and managers see tag values and counts of sessions hidden from the team?
- Should the constructor suggest only OTEL tags, and what should it show when the repository has no
  OTEL tags yet or no uploaded data: a hint with free text still available?
- Does "free text" in the constructor mean typing only a key or a value, or typing the whole
  expression, which is then parsed back into the constructor?
- How should an expression write a tag key or value that contains spaces, `=`, parentheses or quotes,
  or that equals `and`, `or`, `not` or `*`: in double quotes with backslash escapes?
- Are tag keys and values in an expression compared case-sensitively, and are the words `and`, `or`,
  `not` accepted in any letter case?
- Should the rules also apply to every one of these team surfaces: a session or its raw logs opened
  by direct link with the team selected (404 when hidden), session export (statistics and ZIP), tool
  monitoring, tag / branch / attribute value lists, secret audit, and the session count in the team's
  repository list?
- If rules affect budgets, does saving a rule recalculate the current period's spent amount, and do
  budget notices and events already recorded stay unchanged?
- In the Live view, where should a member's own running session appear when the rules exclude it from
  all of their teams: under "No team", or nowhere?
- In a team view, is a session excluded by the rules hidden from its own owner too, so that the owner
  sees it only in their personal views?

## Notes

<!-- Append timestamped notes here as work progresses -->
