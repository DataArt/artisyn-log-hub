---
type: "Task"
title: "Personal Access Tokens and an API Access Skill"
description: "Users create Atlassian-style read-only personal access tokens (admin can disable them, cap their lifetime, revoke, allow per user and watch usage) to call the existing, now documented and versioned Log Hub API; the hook plugin ships a skill that guides an agent to connect with a PAT."
---

# 2026-12-22: Personal Access Tokens and an API Access Skill

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** server | client | hook
**Owner:** denis.tsyplakov
**Created:** 2026-12-22
**Tracker:** GH-268 https://github.com/DataArt/artisyn-log-hub/issues/268

## Description

Raw idea (owner, Russian, paraphrased into English):

A user can create personal access tokens (PAT), as in Atlassian. Through server environment
variables the admin can forbid PATs and set the maximum token lifetime. With a PAT, roughly
everything available today (the existing web API the UI uses) and maybe a separate API — all
documented. Together with the plugin a skill is installed that has a link to the API docs and
instructions: if the user asks to connect to Log Hub directly, here is the doc (link to the
server); ask the user to create a PAT (here is the link); then the skill writes itself a set of
access scripts (the PAT stored in a gitignored file). For now no API beyond what exists today is
added. From the moment the task is released, the API is versioned and we keep in mind that someone
else may use it.

Context:
- Existing hook API keys (`api_keys`, format 2, `docs/knowledgebase/authorization-and-authentificaiton.md`
  "API keys") act as the account on the hook / ingest routes only; the UI routes use the cookie
  session. A PAT is a separate credential for the UI-facing API.
- Related: `2026-12-10-loghub-mcp-server` (GH-233) — agent access through MCP; a PAT is a natural
  credential for it.

## Functional Requirements

- FR-1 (create / list / revoke): a signed-in user creates a PAT in the UI with a name and an expiry
  date, sees it once at creation, lists their tokens (name, created, expires, last used) and revokes
  any of them. Only a hash is stored.
- FR-2 (server-wide switch, **off by default**): PATs are disabled on a fresh install and after an
  upgrade. The admin turns them on in the admin settings (the PAT admin page, FR-8). While off, no
  one can create a PAT and every existing PAT is rejected; the user's PAT page says PATs are
  disabled by the admin. A server env var can additionally force PATs off (it wins over the admin
  setting), and an env var (or admin setting) sets the maximum lifetime; creation with a longer
  expiry is refused and a "no expiry" option exists only when no maximum is set.
- FR-3 (what a PAT can do — **read-only**): a request with a PAT (`Authorization: Bearer <pat>`)
  acts as its owner on the existing **read** routes the UI uses (GET), with the same access rules as
  the owner's cookie session (own sessions, team visibility, roles). Every write route (POST / PUT /
  PATCH / DELETE) refuses a PAT, whatever its content. No new data routes are added in this task.
- FR-4 (exclusions): a PAT cannot manage credentials or the account — creating / revoking PATs or
  hook API keys, changing password / auth settings, admin user management; those stay cookie-session
  only. A read route that returns secrets or credentials (e.g. API-key or PAT lists) is not
  reachable with a PAT either.
- FR-5 (documented API): the routes reachable with a PAT are documented — an API reference served by
  the Log Hub server itself (offline first), linked from the PAT page and the in-app help.
- FR-6 (versioning and compatibility): from the release of this task the public API carries a
  version, the docs state it, and the compatibility rule applies: a documented route or field is not
  removed or changed incompatibly without a new version, because external scripts may depend on it.
- FR-7 (access skill in the plugin): the hook plugin installs a Claude skill that, when the user asks
  to connect to Log Hub directly / query it:
  - points the agent to the API docs on the user's own Log Hub server (URL from the hook config);
  - asks the user to create a PAT and gives the link to the PAT page;
  - stores the PAT in a gitignored file (and makes sure it is ignored), never in a tracked file or
    the transcript-visible command line;
  - writes a small set of access scripts for the user's request against the documented API.
- FR-8 (admin page — all tokens): an admin page lists every PAT of every user (owner, name, created,
  expires, last used, status: active / expired / revoked) with filters by user and status, and lets
  the admin revoke any token. The token value is never shown.
- FR-9 (admin page — per-user permission, **explicit allow**): each user has a "PATs allowed" switch,
  **off by default** for every user (existing and new) — even after the admin turns PATs on
  server-wide, nobody can create a PAT until the admin switches it on for that user. While a user's
  switch is off, the user cannot create a PAT and every existing PAT of theirs is **rejected, not
  revoked**: switching it back on makes those tokens work again (unless expired or revoked
  meanwhile). The user's PAT page says PATs are not enabled for them by the admin. The server-wide
  switch (FR-2) still wins: while it is off, no user can create or use a PAT whatever their
  per-user switch.
- FR-10 (admin page — usage): the admin sees how often PATs are used — a chart of PAT requests over
  time for all tokens together, for one selected user and for one token, with totals for the chosen
  period. Usage is stored as **hourly buckets** (hour, token, user, request count, refused count),
  not one row per request. The buckets are purged by the server's existing **data retention**
  (`docs/knowledgebase/data-retention.md`): they follow its retention settings and audit, no
  separate retention of their own.

## Non-Functional Requirements

- Security: PATs are hashed at rest, shown once, rejected after revoke / expiry / disable within the
  key-cache TTL, and failed PAT attempts fall under a throttle like the API-key one.
- Offline first: the API docs and the skill's instructions ship with the product; no internet link
  is the only source.
- Backward compatibility: older hooks without the skill keep working; existing API keys and cookie
  sessions are unchanged.

## Acceptance Criteria

- [ ] AC-1 (FR-1): a user creates a PAT, sees its value once, finds it in the list with expiry and
      last-used, revokes it, and the next request with it gets 401.
- [ ] AC-2 (FR-2): on a fresh install and right after an upgrade the admin setting shows PATs
      off and a user cannot create one; after the admin turns them on, creation works; turning them
      off again makes an existing PAT get 401. With the "force off" env var set, the admin cannot
      turn PATs on (the page says why). With a maximum lifetime of N days, creating a token with a
      longer expiry is refused.
- [ ] AC-3 (FR-3): a PAT request to a session-list / session-detail route returns the same data the
      owner sees in the UI, and another user's private repository returns 404 as for the cookie
      session.
- [ ] AC-4 (FR-3, FR-4): a PAT request to any write route (e.g. changing repository settings,
      deleting a session) is refused and changes nothing; a PAT request to create a PAT, create an
      API key, change the password or list API keys / PATs is refused.
- [ ] AC-5 (FR-5): the API reference is reachable on the Log Hub server without internet and lists
      every PAT-reachable route with its version.
- [ ] AC-6 (FR-6): the API version is visible in the docs (and in responses or a version route), and
      the compatibility rule is written in the KB.
- [ ] AC-7 (FR-7): after a hook install, the skill is present; asked "connect to Log Hub", the agent
      gives the docs link and the PAT page link of the configured server, saves the PAT into a
      gitignored file and produces working access scripts.
- [ ] AC-8 (FR-8): the admin page lists the PATs of several users with status, filters by user,
      and revoking a token there makes the next request with it get 401.
- [ ] AC-9 (FR-9): with PATs on server-wide, a user the admin has not switched on cannot create a
      PAT (UI and API refuse, with a message). After the admin switches user U on, U creates a PAT
      that works; after switching U off, that PAT gets 401 but stays in the list as active;
      switching U on again makes the same PAT work without re-issuing it.
- [ ] AC-10 (FR-10): after N PAT requests by user U within one hour, the usage chart shows N in that
      hour's bucket for "all users", for U and for the token, and the period total equals N.
- [ ] AC-11 (FR-10): usage buckets older than the data retention period are removed by the
      retention job like other retained data.

## Open Questions

- Env var names; default maximum lifetime; is the maximum lifetime an env var, an admin setting or
  both (env as the upper bound)?
- API reference format: OpenAPI generated from the server, or a hand-written `user-docs/` page?
- Versioning scheme: path prefix (`/api/v1/` exists today — keep it as v1?) or a header.
- Does the PAT work for the hook routes too, or stay strictly separate from hook API keys?
- Relation to the MCP server task (GH-233): same credential, same documented API?
- Usage counting (FR-10): is a per-route-group breakdown inside the hourly bucket needed?

## Notes

<!-- Append timestamped notes here as work progresses -->
