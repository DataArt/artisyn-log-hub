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

## Notes

<!-- Append timestamped notes here as work progresses -->
