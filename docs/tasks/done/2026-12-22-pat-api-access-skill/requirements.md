---
type: "Task"
title: "Personal Access Tokens and an API Access Skill"
description: "Users create Atlassian-style read-only personal access tokens (admin can disable them, cap their lifetime, revoke, allow per user and watch usage) to call the existing, now documented and versioned Log Hub API; the hook plugin ships a skill that guides an agent to connect with a PAT."
---

# 2026-12-22: Personal Access Tokens and an API Access Skill

**Status:** done
**Archived:** 2026-12-25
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
- Related: `2026-12-10-loghub-mcp-server` (GH-233) — agent access through MCP. This task does not depend on it: the
  owner decided that whoever needs MCP can wrap the PAT API in their own server.

## Functional Requirements

- FR-1 (create / list / revoke): a signed-in user creates a PAT in the UI with a name and an expiry
  date, sees it once at creation, lists their tokens (name, created, expires, last used) and revokes
  any of them. Only a hash is stored.
- FR-2 (server-wide switch, **off by default**): PATs are disabled on a fresh install and after an
  upgrade. The admin turns them on in the admin settings (the PAT admin page, FR-8). While off, no
  one can create a PAT and every existing PAT is rejected; the user's PAT page says PATs are
  disabled by the admin. The server env var `PAT_ENABLED=false` additionally forces PATs off (it
  wins over the admin setting).
  - Maximum lifetime: an admin setting, **365 days by default**, which the admin can change or clear;
    the env var `PAT_MAX_LIFETIME_DAYS` (unset by default) is an upper bound the admin setting cannot
    exceed or clear. Creation with a longer expiry is refused, and a "no expiry" option exists only
    when neither sets a maximum.
  - Setting or lowering the maximum also shortens existing PATs, those without expiry included: a PAT
    expires at the earlier of its own expiry and its creation date plus the current maximum.
- FR-3 (what a PAT can do — **read-only**): a request with a PAT (`Authorization: Bearer <pat>`)
  acts as its owner on the existing **read** routes the UI uses (GET), with the same access rules as
  the owner's cookie session (own sessions, team visibility, roles). Every write route (POST / PUT /
  PATCH / DELETE) refuses a PAT, whatever its content. No new data routes are added in this task.
  Raw session logs, export downloads and secret-audit reports are readable with a PAT.
  - Allowed (84 GET routes): `/api/v1/repositories/*`, `/api/v1/teams/*`, `/api/v1/sessions/*`,
    `/api/v1/otel/live*`, `/api/v1/model-pricing`, `/api/v1/ai-tool-versions/*`, `/api/v1/auth/me`,
    `/api/v1/budget-notices` and `/api/v1/invitations`.
  - Not allowed inside those prefixes: the two import-status routes (a PAT cannot start an import), and
    `…/sessions/:sessionId/logs` and `…/logs/delta` (a legacy and a UI-internal format; the same raw
    logs are read through `…/logs/parts`).
  - Everything else is refused. An export is started in the UI; a PAT reads its status and downloads it.
- FR-4 (exclusions): a PAT cannot manage credentials or the account — creating / revoking PATs or
  hook API keys, changing password / auth settings, admin user management; those stay cookie-session
  only. A read route that returns secrets or credentials (e.g. API-key or PAT lists) is not
  reachable with a PAT either. Every route under `/api/v1/admin/*` refuses a PAT, also when its owner
  is an admin.
- FR-5 (documented API): the routes reachable with a PAT are documented — an OpenAPI document served
  by the Log Hub server itself (offline first), with a readable reference, linked from the PAT page
  and the in-app help. It is a good reference, not a bare route dump: every route, parameter and
  response field has a description, and routes have examples.
  - The descriptions are written in the code, next to the routes and fields; the OpenAPI document is
    only generated from it and never edited.
  - The descriptions are checked against the code for being true and useful, not only present; the
    rule for all REST routes is in `.claude/rules/server.md`, "API descriptions (OpenAPI)".
- FR-6 (versioning and compatibility): from the release of this task the public API carries a
  version, the docs state it, and the compatibility rule applies: a documented route or field is not
  removed or changed incompatibly without a new version, because external scripts may depend on it.
- FR-7 (access skill in the plugin): the hook plugin installs a Claude skill that, when the user asks
  to connect to Log Hub directly / query it:
  - points the agent to the API docs on the user's own Log Hub server (URL from the hook config);
  - asks the user to create a PAT and gives the link to the PAT page;
  - before that, checks that PATs are available, and if not says which case applies (server too old,
    PATs off server-wide, PATs not enabled for this user) and what to ask the admin for;
  - creates a gitignored file with an empty placeholder (and makes sure it is ignored) and asks the
    user to paste the PAT into it: the agent never asks for, reads or prints the value, so it never
    appears in a tracked file, a command line or the session transcript;
  - writes a small set of access scripts for the user's request against the documented API; a script
    reads the PAT from that file itself.
- FR-14 (questions about the data): with the PAT in place, the same skill answers the user's free-form
  questions about their Log Hub data, e.g. "how many sessions did I have in December" or "how many
  tokens did I spend".
  - The skill's `description` starts with this trigger: "ALWAYS when the user asks to analyze Claude
    logs or sessions, or asks about data in Log Hub, use this skill." It also names connecting to
    Log Hub directly (FR-7).
  - The skill holds no list of supported questions: the agent finds the fitting routes in the API
    reference, writes or reuses a script that fetches and aggregates the data, and answers from its
    output.
  - Scripts are always written in Node.js, which the hook already requires, and use only its built-in
    modules; nothing is installed for them.
  - The answer states what it covers (period, time zone, repositories, whose sessions) and says when
    the data cannot answer the question, e.g. when the period is older than the server's data
    retention.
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
  not one row per request. The server's existing **data retention** job
  (`docs/knowledgebase/data-retention.md`) deletes buckets older than `SESSION_RETENTION_DAYS` in a
  step of its own, independent of the session purge, and logs the deleted count; there is no
  separate retention setting. There is no breakdown by route.
- FR-11 (server log): every request made with a PAT is written to the server log (time, token id,
  user id, method, path, status), never the token value.
- FR-12 (list retention): a revoked or expired PAT stays in the user's and the admin's lists for
  `SESSION_RETENTION_DAYS` after its revocation or expiry; then the retention job deletes it.
- FR-13 (concurrency guard): at most 1000 simultaneous requests with valid PATs per server worker
  (`PAT_MAX_CONCURRENT_REQUESTS`); the excess gets 429 with `Retry-After` and counts as refused in
  the usage the admin sees. It is a breakage guard, not a quota.

### Wireframes

![User page: create a token, see it once, list and revoke](wireframes/user-access-tokens.svg)

![User page while tokens are disabled server-wide or for the user](wireframes/user-access-tokens-disabled.svg)

![Admin page: server-wide setting and all tokens](wireframes/admin-access-tokens.svg)

![Admin setting when off by default and when forced off by the environment](wireframes/admin-access-tokens-off.svg)

![Admin Users tab: per-user "PATs allowed" switch](wireframes/admin-users-pat-allowed.svg)

![Admin page: token usage chart and totals](wireframes/admin-access-tokens-usage.svg)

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
      gives the docs link and the PAT page link of the configured server, creates the gitignored
      file for the user to paste the PAT into and produces working access scripts; the PAT value does
      not appear in the session transcript.
- [ ] AC-8 (FR-8): the admin page lists the PATs of several users with status, filters by user,
      and revoking a token there makes the next request with it get 401.
- [ ] AC-9 (FR-9): with PATs on server-wide, a user the admin has not switched on cannot create a
      PAT (UI and API refuse, with a message). After the admin switches user U on, U creates a PAT
      that works; after switching U off, that PAT gets 401 but stays in the list as active;
      switching U on again makes the same PAT work without re-issuing it.
- [ ] AC-10 (FR-10): within one minute after N PAT requests by user U, M of them refused, made in
      one hour, that hour's bucket shows N requests and M refused for "all users", for U and for the
      token, and the period totals are the same.
- [ ] AC-11 (FR-10): usage buckets older than the data retention period are removed by the
      retention job, also when no session was purged in that run.
- [ ] AC-12 (FR-1, FR-2): an expired PAT gets 401 and is shown as expired in the user's and the
      admin's lists. A PAT without expiry can be created only when no maximum lifetime is set; the
      API refuses it otherwise.
- [ ] AC-13 (Security): repeated invalid PATs from one source get 429 with `Retry-After`, while a
      valid PAT keeps working. No list response contains a token value or its hash.
- [ ] AC-14 (FR-7): against a server without PAT support, with PATs off server-wide, or for a user
      without permission, the skill says which case applies and what to ask the admin for.
- [ ] AC-15 (FR-3, FR-4): a PAT is refused on a GET route that is not on the allowlist and on every
      hook route, both as `Authorization: Bearer` and as `X-API-Key`; the VS Code extension's token
      keeps working as before.
- [ ] AC-16 (FR-2): lowering the maximum lifetime below the age of an existing PAT makes its next
      request get 401 and shows it as expired; with `PAT_MAX_LIFETIME_DAYS` set, the admin cannot
      save a larger or empty maximum.
- [ ] AC-17 (FR-3, FR-4): a PAT reads the owner's raw session logs, an export download and a
      secret-audit report; an admin's PAT is refused on every `/api/v1/admin/*` route.
- [ ] AC-18 (FR-11): a PAT request leaves one server log line with the token id and without the
      token value.
- [ ] AC-19 (FR-12): the retention job removes a PAT revoked or expired longer ago than
      `SESSION_RETENTION_DAYS` and keeps a more recent one.
- [ ] AC-20 (FR-13): with the limit set low, requests above it get 429 with `Retry-After` and appear
      in the refused count.
- [x] AC-21 (FR-14): with a PAT in the file, the agent answers a question about the number of sessions
      and one about tokens for a given month, neither of them named in the skill, with the numbers the
      UI shows for the same scope, using Node.js scripts without installed packages.
- [x] AC-22 (FR-14): asked about a period older than the data retention, the agent says the data is
      incomplete instead of giving a number as if it were complete.

## Common sense considerations

- PAT access is an explicit allowlist enforced in one place: a route not on it, including any route
  added later, refuses a PAT, and the API reference is generated from or checked against that list.
- A PAT does not work on the hook / ingest routes, and a hook API key does not work as a PAT.
- PATs live in their own table, not in `api_keys`, so that neither the `X-API-Key` check nor an older
  server version after a rollback can accept a read-only PAT as a hook key.
- A PAT has its own recognisable prefix (`lhp_`), because `Authorization: Bearer` already carries the
  VS Code extension token, whose behaviour does not change.
- Revoking sets a "revoked" date and keeps the row.
- A PAT name is unique among the user's non-revoked tokens; the name of a revoked one can be reused.
- After a server rollback PATs stop working, and the tokens and usage stay in the database for the
  next upgrade; the migration only adds tables and columns.
- The admin's PAT settings live in a general server-settings store, because the M2M switch
  (`2026-12-23-m2m-platform-token`) needs a persistent admin setting too.
- Revoking and switching off take effect on the next request in every worker of the same server; other
  server instances follow within `API_KEY_CACHE_TTL_SECONDS`.
- User endpoints: `GET/POST /api/v1/personal-access-tokens`, `DELETE /api/v1/personal-access-tokens/:id`.
- Admin endpoints: `GET/PUT /api/v1/admin/pat/settings`, `GET /api/v1/admin/pat/tokens`,
  `DELETE /api/v1/admin/pat/tokens/:id`, `PUT /api/v1/admin/users/:id/pat-allowed`,
  `GET /api/v1/admin/pat/usage`.
- Answers to a refused PAT request: 401 for an unknown, expired, revoked or switched-off PAT; 403 with
  a stable error code (`pat_read_only`, `pat_route_not_allowed`) for a valid PAT on a write or
  excluded route; 429 with `Retry-After` when throttled.
- "Request count" is every request with a known PAT, refused ones included; "refused count" is those
  answered 401, 403 or 429 because of the PAT rules. Unknown tokens are not counted.
- The usage view shows refused requests as a total beside the chart, not as a chart series.
- Usage counts and "last used" are collected in memory and written at least once a minute and on
  shutdown; a crash may lose that last interval.
- The usage chart cannot look back further than `SESSION_RETENTION_DAYS` (30 days by default).
- Deleting a user account deletes that user's PATs and their usage, as for API keys.
- If the user pastes a PAT into the chat anyway, the skill asks them to revoke it and create a new one.
- Outside a git repository the skill stores the PAT in the user's `~/.artisyn/` folder.
- The skill learns whether the server supports PATs and has them switched on from an additive
  capability in the public `/health/version` response; the per-user permission is shown on the PAT page.
- The API keeps the existing `/api/v1/` path prefix as its version 1.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

- 2026-12-23: every GET route was checked against the code: `research/get-routes-audit.md`.
- 2026-12-23: the API reference can be generated from the existing TypeScript types; PoC and numbers:
  [docs/pocs/2026-12-23-1341-openapi-from-ts-types](../../../pocs/2026-12-23-1341-openapi-from-ts-types/README.md).
