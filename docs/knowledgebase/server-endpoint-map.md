---
type: "API Endpoint Map"
title: "Server HTTP API map"
description: "The server's HTTP API: guards legend, access-control rules, cross-cutting API behaviour (security headers, errors, body limits, hook-route compatibility), a one-line-per-controller index and the routes whose behaviour is not obvious from their code."
tags:
  - server
  - api
  - auth
generated: { by: "claude-code", at: "2026-12-29T18:00:00+04:00" }
---

# Server HTTP API map

This article holds what the controllers do not say on their own: guards, access rules,
cross-cutting conventions, hook-route compatibility and the routes with surprising behaviour. It
does **not** list every route — find routes with one grep (`@Get(` / `@Post(` / `@Put(` /
`@Patch(` / `@Delete(` under `server/src`, or the `ce` skill), starting from the
[controller index](#controller-index).

Request/response shapes live in the DTO / `*.types.ts` files and in the API contract registry
(`server/test/contract/registry/f<NN>-*.ts`, one family per area; the router meta-test fails
when a route has no row). Client twins of most response types live in
`client/src/models/<area>.ts`; the raw session logs payload is typed in `client/src/viewer/api.ts`.
Update this article when a guard, an access rule or a cross-cutting convention changes, when a
controller is added, or when a new route has behaviour a reader would not guess.

---

## Guards legend

Guard shorthands used below (class-level and method-level `@UseGuards` combined):

| Shorthand | Guards | Meaning |
|---|---|---|
| `public` | none | No authentication. |
| `session` | `SessionAuthGuard` | Cookie session (`__Host-loghub.sid` on a Secure request, else `connect.sid` — names only via `common/session-cookie.ts`; `sameSite: lax`, 1 h rolling; a disabled user's session is rejected). 401 otherwise. |
| `api-key` | `ApiKeyAuthGuard` (`api-keys/api-key-auth.guard.ts`) | `X-API-Key` header; `req.user` = the key's owner. Used by the hook. On `LOG_INGEST_ROUTES` and `HOOK_API_ROUTES` the key is already checked by `ApiKeyPrecheckMiddleware` before any body middleware (401 / 429, body discarded unread, connection kept open); the guard reuses that result. |
| `admin` | `SessionAuthGuard` + `AdminGuard` | Site admin role. |
| `cookie-session` | `SessionAuthGuard` + `CookieSessionGuard` (`pat/cookie-session.guard.ts`) | As `session`, but a VS Code token gets 403 `cookie_session_required`. Only for managing personal access tokens. |
| `pat-readable` | the global `PatAccessGuard` + `@PatReadable(...)` on the handler | Runs before the guards above and concerns only requests with a personal access token: a GET / HEAD handler with the marker lets them through to its own guards, any other answers 403. Rules: [public-api.md](public-api.md). |
| `admin-or-team-owner` | `SessionAuthGuard` + `AdminOrTeamOwnerGuard` | Site admin, or owner or manager of *any* team (no `:teamId` involved). |
| `team-member` | `SessionAuthGuard` + `TeamAccessGuard` | Member of `:teamId`. Unknown team, non-numeric id and non-member all answer the same 404 `Team not found` (FR-6). |
| `team-manager` | `SessionAuthGuard` + `TeamManagerGuard` | Owner or manager of `:teamId` (the co-owners). A non-member gets the same 404; a member who is neither keeps 403. The default for team-management routes. |
| `team-manager-404` | `SessionAuthGuard` + `TeamManagerOrNotFoundGuard` (and its subclass `SecretPatternOwnerGuard`) | As `team-manager`, but a member who is neither owner nor manager gets the outsider's 404. |
| `team-owner` | `SessionAuthGuard` + `TeamOwnerGuard` | Owner of `:teamId` only. A non-member gets the same 404; any other member (managers included) keeps 403. Used only by the owner-exclusive routes: `DELETE /teams/:teamId` and `POST /teams/:teamId/transfer`. |
| `mode:<m…>` | `AuthModeGuard` + `@AllowedAuthModes(...)` | Route exists only in the listed `AUTH_MODE`s; any other mode → **404** (not 403), checked before any credential guard. |
| `local` | `LocalAuthGuard` | Passport email/password check (login only). |
| `auto-identify` | `AutoIdentifyGuard` | Mode `none` only: silently logs in a local caller with no session (see Auth flows). |

Guards live in `server/src/common/guards/` (`admin`, `admin-or-team-owner`, `team-access`,
`team-manager`, `team-owner`) and `server/src/auth/guards/` (`session-auth`, `auth-mode`, `auto-identify`,
`local-auth`). **No team guard and no repository access check has an admin bypass** — the
admin role grants no session-data access (see [Access-control rules](#access-control-rules)).

---

## Access-control rules

Most repository routes are only `session`-guarded; the real check is in the handler/service.

- **Repository access** — `RepositoriesService.assertRepoAccess(user, repoId, teamId?)`:
  without `teamId` the caller must own the repo (personal view); with `?teamId` the caller must
  be a member of that team, the team must link the repo's URL **and the row's owner must be a
  current member** (FR-1). Every refusal is the same 404 `Repository not found` as an unknown id
  (FR-6). A non-positive `teamId` → 400. Repos are private to their owner even for an admin.
  It returns the row: pass it on (the optional last argument `loadedRepo`) instead of reading it
  again; `TeamAccessGuard` leaves the team row on `request.team` for the same purpose.
- **Team-context data = the current members' repository rows** (`logs/team-member-repos.sql.ts`,
  `teamMemberRepoRowsSelect`): linked URL ∩ rows owned by current members. `resolveRepoIds`,
  `assertSessionVisible`, `resolveSessionLogsAccess` and `buildSessionListConditions` read it,
  and the SQL in `otel/` and `budgets/` applies the same member join; the old "fall back to the
  requested `repoId`" is gone, so a URL no current member owns reads as no data. Rules and
  rationale: [authorization-and-authentificaiton.md](authorization-and-authentificaiton.md) §
  "Team repository rows (current members only)".
- **Stricter: owner or team owner / manager** — `assertRepoOwnerOrTeamOwner` for every
  export/import route, `sessions/export-scope` and `recompute-all-sessions`: personal owner, or
  the **owner or a manager** of `teamId` (`RepositoriesService.isTeamOwnerOrManager`; a plain
  member or trainer-only → 403). `teamId` is a query param on GETs and a body field on POSTs;
  forgetting it on a team call wrongly 403s a team owner. Export/import **job** routes
  check the job's owner: another user's job id answers 404 like an unknown one.
- **Owner-only data** — `GET .../sessions/:sessionId/logs`, its incremental twin
  `.../logs/delta` and the parts routes `.../logs/parts` and `.../logs/parts/:partSessionId/:logType`
  (raw conversation; one shared check, `resolveSessionLogsAccess`) are owner-only
  (owner = `userId` of the session's artisyn log); exceptions only with `?teamId`: the team
  owner or a manager, or a `team-with-prompts` caller (trainer) in a restricted team, and only for members who have
  acknowledged the disclosure, whose session is linked to one of the team's member rows. In a
  transparent team a session is readable only while its owner is a current member. A session that the
  team link's session rules hide is 404 with that `?teamId`, for its owner too. Refusals that
  mean "not yours" are 404. Non-owners get the harness snapshot and system context through the
  FR-23 projection (`logs/harness-viewer-projection.ts`): bodies of the owner's user / plugin /
  org-synced skills, commands, workflows, untracked rules and user-scope MCP configs are stripped
  (stored data unchanged; also applies to the parts and the export). `DELETE
  /api/v1/sessions/:sessionId` is owner-only, admins included.
- **Team access-mode gate** — every team-scoped read (`?teamId`) resolves one `TeamScope`
  (`RepositoriesService.resolveTeamScope`, type in `logs/team-scope.ts`): `accessMode`
  (`transparent` | `restricted`), `visibility` (`own-only` | `team-with-prompts`; the former
  `team-no-prompts` was removed on 2026-12-09), `visibleUserIds`, `filteredLinkIds`, `analyticsAllowed`. Role
  flags (manager, ADLC trainer) widen data visibility only in `restricted` teams (owner, manager
  and trainer all get `team-with-prompts`; trainer-only has `analyticsAllowed: false`); members who have not acknowledged the disclosure
  are invisible to everyone. Consequences per route kind:
  - list/aggregate routes **row-filter** (a plain member sees only own rows, not a 403);
  - per-session `:sessionId` routes **404** `Session not found` when the session is not shared
    with the team or its owner is not visible (`assertSessionVisible`, FR-6 — was 403); the
    change-surface, OKF and OTEL session routes answer an
    empty / `computed: false` payload for a session outside the scope instead of a 404;
  - `analytics/*`, `reports/*`, `otel/facts` and team OTEL **403** when `analyticsAllowed` is
    false; the session-list support routes (`sessions/branches`, `session-attribution/values`,
    `session-tags/values`, `contexts`, `sessions/:sessionId/contexts`) are deliberately not
    analytics-gated;
  - the **session rules** of the team's repository links (`filteredLinkIds`) are part of the same row
    filter: every team-scoped read leaves the hidden sessions out, whatever the caller's role, and a
    request for one of them answers as for a session outside the team. How a new team read must filter:
    [team-session-rules.md](team-session-rules.md) § "Adding a team read";
  - any prompt hiding is a projection, not a `WHERE`; no team scope masks `firstPrompt` any
    more (a `null` there means the session has none). Members' e-mails are no longer masked
    for a manager either (tool monitoring, active-sessions analytics, OTEL facts).
  - budgets and Spend (`BudgetAccessService`, one `ScopeAccess` per request) are the exception
    to "row-filter": see **Budgets: owner-or-manager** below.

  Full matrix and rationale: [authorization-and-authentificaiton.md](authorization-and-authentificaiton.md)
  § "Team access modes" and § "Team visibility and restricted access".
- **Budgets: owner-or-manager** — `logs/budgets/budget-access.service.ts` resolves the scope
  of every budget / Spend route: `/repositories/:repoId/…` = the personal `repo` scope
  (`assertRepoAccess`, the owner manages it), `…?teamId=T` = the `team-repo` scope,
  `/teams/:teamId/…` = the whole-team `team` scope (non-member or unknown team → 404, FR-6). In team scopes only the
  **team owner and managers** (`team_members.is_manager`) may create / edit / delete budgets
  (`canManage`, 403 otherwise — no admin bypass; as for every co-owner right, managers count in
  `transparent` teams too). The budgets list, the event log and `spend/sessions` need
  `analyticsAllowed` (`fullView`, 403 otherwise); `spend` answers every member, with a
  `restricted` own-spend view for a caller without it. `analytics/budget-burn` and
  `reports/budget` keep the usual analytics 403.
- **Hook (`api-key`) routes** act on the key owner's data only: a session owned by another user
  answers 404 (post-turn submissions, OKF facts) or 409 (OTEL realtime), never confirming it
  exists. See [hook-api-versioning.md](hook-api-versioning.md) § "Uploads into another user's session".
- **Localhost-only identify** — `POST /api/v1/auth/identify` and the `auto-identify` guard on
  `GET /api/v1/auth/me` accept only `127.0.0.1`/`::1` by `req.socket.remoteAddress` (never
  `X-Forwarded-For`), plus the container's own default gateway when containerized and the
  exact addresses in `AUTH_NONE_TRUSTED_PEERS`. 403 otherwise (`error: "not_local"`, the message
  names the peer). `GET /api/v1/auth/local-check` (mode `none` only) returns `{local, peer}` for
  the release installer's self-check.
- **Route order** — literal segments must be declared before parametric siblings in the
  controller (`repositories/hooks` before `:repoId`, `teams/pending-disclosures` before
  `:teamId`): Nest matches in declaration order and the `ParseIntPipe` would 400.

---

## Cross-cutting behaviour

- **Security headers** on every response (API, SPA, static): `Content-Security-Policy`
  (same-origin, `frame-ancestors 'self' vscode-webview: vscode-file:` — only desktop VS Code
  webviews (the Log Hub extension) may frame the app, no website can; `'unsafe-inline'` for styles only, no
  `upgrade-insecure-requests` so plain-HTTP internal deployments work), `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, and helmet's default HSTS
  (`Strict-Transport-Security: max-age=31536000; includeSubDomains`; browsers ignore it over
  plain HTTP). Set by `common/security-headers.ts` in
  `AppModule.configure()` (helmet) before session/passport/body parsers; `main.ts` also
  registers an earlier `X-Frame-Options` / `frame-ancestors` middleware. Both take the value from
  the one `FRAME_ANCESTORS` constant in `security-headers.ts`.
- **Mode 1 identity hint** `X-LogHub-Identify-As: <email>` (`auth/identify-hint.middleware.ts`,
  registered in `AppModule` right after session/passport, so before every guard): under
  `AUTH_MODE=none`, for a localhost request with no session, an existing enabled user with that
  email is logged in for that one request (`session: false`, no cookie). It never creates a user.
  A header naming no enabled user leaves the request unauthenticated and `AutoIdentifyGuard`
  skips its fallback. Other modes and non-local requests ignore it. Used by the VS Code
  extension's frames, where the `SameSite=Lax` cookie never sticks.
- **VS Code token** `Authorization: Bearer <token>` (`vscode-auth/vscode-bearer.middleware.ts`,
  registered right after the identity hint, same routes): every auth mode; an unauthenticated
  request with a valid, unexpired `api_keys` row of **kind `vscode`** of an enabled user is logged
  in for that request only (`session: false`, no cookie). A hook key (kind `hook`) never signs in.
  A refused token counts against the failed-key throttle, leaves the request unauthenticated and,
  like a refused hint, stops `AutoIdentifyGuard`'s Mode 1 fallback.
- **Personal access token** `Authorization: Bearer lhp_…` (`pat/pat.middleware.ts`, after the session
  and before the VS Code token, not on the hook and M2M routes): signs in its owner for one request and
  wins over a session cookie. It reads only the handlers marked `@PatReadable`. A bad token is answered
  by the middleware on every route, public ones included: 401 `pat_invalid` / `pat_revoked` /
  `pat_expired` / `pat_disabled` / `pat_user_not_allowed`, 429 `pat_throttled` /
  `pat_too_many_requests`; the guard answers 403 `pat_read_only` / `pat_route_not_allowed`. **A marked
  handler and its response type are public API:** no incompatible change within v1. Rules, the OpenAPI
  document `/openapi/v1.json` (a static file, not a route) and how to mark a route:
  [public-api.md](public-api.md).
- **`Cache-Control: no-store`** on every `/api/*` and `/health*` answer (FR-15,
  `noStoreApiResponses` in `security-headers.ts`, set up front so 401s and parser errors carry it
  too). No route on those paths may set another `Cache-Control`.
- **Anonymous noise is aggregated** (FR-32): 401/404 answers to callers without a session are
  counted in `common/anonymous-error-log.ts` (a `bounded-counter`) and logged as one summary line
  per minute; every logged URL goes through `safeLogText` (512 chars, control characters escaped).
- **Bounded per-source counters** (FR-33): `common/bounded-counter.ts` — an LRU of at most
  `RATE_TRACKER_MAX_SOURCES` keys per worker with expiring windows, keyed by `clientIp()` through
  `TRUST_PROXY`, IPv6 grouped by /64. Used by the request-rate tracker, the failed-key throttle
  and the anonymous 401/404 counter. The password-mode `LoginBackoffService` /
  `AuthRateLimitService` still use `rate-limiter-flexible`.
- **Validation** — global `ValidationPipe({ whitelist: true })`: DTO-decorated bodies are
  validated (400) and unknown fields are stripped, not rejected.
- **Error body** — `common/http-exception.filter.ts` (global) always answers
  `{ statusCode, message, error?, conflicts?, field?, code?, existing? }`; validation-pipe arrays are joined
  into one `message`; `retryAfterSeconds` becomes a `Retry-After` header (429s). Machine-readable
  reasons travel in `error` (e.g. `password_mismatch`, `weak_password`,
  `invalid_current_password`, `email_not_confirmed`, `user_not_registered`); `field` + `code` on
  tool-monitoring config 400s; `conflicts[]` on import 409s; `existing` (the object already there)
  only on M2M 409s.
- **M2M API** (`/api/m2m/v1`, `server/src/m2m/`) — `M2mAuthMiddleware` checks the token before the
  body is parsed; there is no `req.user`. Every error has a stable snake_case `error`
  (`m2m-errors.ts`). `m2m_log` gets:
  - a change, in the transaction of the change: a changing handler goes through
    `M2mWriteService.run()`, which writes the record only when `changed` is true;
  - any failure of a call with a valid token, body-parser errors and unknown routes included: the
    middleware registers an error-answer hook (`common/error-answer-hook.ts`) that
    `HttpExceptionFilter` awaits before it answers;
  - refused calls (no, wrong or throttled token, switched off), counted per address, reason and
    10 minutes in memory and upserted every 2 s and at shutdown.

  Every handler has `@M2mAction(id)`; the ids live in `m2m-actions.ts`. Targets lose tokens, keys and
  password links in `m2m-log-text.ts`.

  Team rules: every changing team call first locks the team row (`TeamsService.lockTeam`); the
  switch to `transparent` and accepting an invitation take the same lock, so the access mode a
  person acknowledged is still the team's when they join. Adding a member accepts their pending
  invitation. Links need no uploaded data (`linkRepository` with `requireMemberData: false`), but
  `remoteRepoUrl` (`m2m-repo-url.ts`) accepts only remote addresses and stores the form ingest uses.
  Linking or adding a repository that is already there answers 200 instead of 201.

  Settings rules: the budget, tool-monitoring and secret routes work on a level that
  `m2m-setting-levels.service.ts` opens: a team, a team link (also one nobody has uploaded to) or a
  user's repository. A change first locks the team row or the user's repository row. The checks and
  writes are those of the UI services. An equal update writes nothing: no data, no `updated_at`, no
  `m2m_log` record. A changed team configuration queues the statistics recompute of the link
  (`team_repo_recompute_queue`); a changed user configuration recomputes before the answer. Every 400
  uses one of the codes in `m2m-errors.ts`; the reason is in `message`. A budget event of an M2M
  change has `M2M <token id>` as its actor.

  `GET` / `PUT /teams/:teamId/repositories/:id/session-rules` (actions `session-rules.read` /
  `session-rules.update`) use `TeamSessionRulesService` like the UI. An invalid expression is
  `validation_failed` with the numbers `ruleIndex` and `position`; the exception filter passes both
  through, here and in v1.
- **Status conventions** — 404 (not 403) for a route inactive in the current auth mode and for
  resources the caller may not know exist: unknown and "not yours" (not the owner, not a member,
  a repo outside the team's shared rows, another user's job) answer the **same** 404 body on
  repository, session, team and export/import-job routes, and a non-numeric id is 404, not 500
  (FR-6). A member whose team role is too low keeps 403 — the client's budgets, home and
  hook-state views rely on it. `invalid_current_password` and `account_disabled` are 403, never 401,
  because the client force-logs-out on any 401. Unauthenticated email flows (forgot, resend) are
  enumeration-safe: always 200. Login has a progressive 429 backoff; signup/forgot/resend/reset
  are rate-limited per IP/email — see [authorization-and-authentificaiton.md](authorization-and-authentificaiton.md).
- **No GET mutates state** under a cookie session (e.g. export download leaves the job in
  place) — checked by the `security-check` skill.
- **Ingest order** on `LOG_INGEST_ROUTES` and `HOOK_API_ROUTES` (`app.module.ts`):
  `X-LogHub-Accept-Encoding` answer header (`/api/v2/logs*` and `/api/v2/otel-realtime` only, so
  every answer including the precheck's 401 / 429 carries it: `zstd, gzip` where the route takes
  zstd and the server's zlib has it, else `gzip`) → API-key precheck (401 / 429 before any body
  byte is inflated or parsed; session and passport middleware do not run there) →
  `Content-Encoding` check, split per route (415 for anything but `gzip` / `identity` / absent;
  `/api/v2/otel-realtime` also takes `zstd`) → streamed bounded inflate
  (`logs/gzip-sniff.middleware.ts` on top of the shared `logs/body-encoding.ts`, see
  [algorithms/ingest-body-inflate.md](algorithms/ingest-body-inflate.md); `otel-realtime` has its
  own pre-parser that inflates declared or sniffed gzip / zstd under 1 MiB and parses the JSON) →
  parsers. Failed keys per source
  over `API_KEY_FAIL_LIMIT` per 10 min → 429 + `Retry-After` (`api-keys/api-key-fail-throttle.ts`,
  one summary log line per window); a valid key is never throttled.
- **Body limits** (`common/body-limits.ts`, `common/logs-body-limit.ts`; oversize → 413):
  `POST /api/v2/logs` and `POST /api/v2/logs/append` (`LOG_INGEST_ROUTES`) use
  `LOGS_MAX_BODY_MB` (counted inflated, while streaming) and `LOGS_MAX_GZIP_RATIO` (checked once
  past 16 MiB inflated); the hook JSON POSTs listed in `HOOK_API_ROUTES` get
  `HOOK_API_BODY_LIMIT`; `POST /api/v1/perf/tab-summary` takes JSON up to `TAB_SUMMARY_BODY_LIMIT`
  (16 KB); everything else `GLOBAL_BODY_LIMIT`. A new hook-called POST must be
  added to `HOOK_API_ROUTES`. Parsers are wrapped in `throwMiddlewareErrors()` so a 413/400 is not
  rewritten to 404 by serve-static. Details: [hook-api-versioning.md](hook-api-versioning.md) § "Per-route body limits".
- **Pagination / caps** — lists are mostly unpaginated. The explicit caps are constants:
  `CALLS_PAGE_SIZE_MAX` (tool-monitoring calls), `ACTIVE_SESSIONS_MAX_LIMIT`,
  `CHANGE_SURFACE_MAX_FILE_ROWS` (with a `truncated` flag), `OTEL_MAX_PERIOD_DAYS` /
  `OTEL_SESSIONS_LIMIT` (repo OTEL facts), `OTEL_REALTIME_MAX_LINES`.
- **Common analytics/report params** — `startDate`/`endDate` (required on analytics and
  reports), `teamId`, `branches`, `users`, repeatable `attr=<key>:<op>:<value>`, and on some
  routes `groupBy` (`none`|`branch`|`user`|`attr:<key>`). Parsed by
  `logs/analytics/analytics-query.ts` and `logs/attribute-filter.sql.ts`; unknown key or
  type mismatch → 400. Each `reports/X` twin returns a body byte-identical to its `analytics/X`
  route (same service), except `reports/tool-analytics`: it has no `activity` and no
  `activityBuckets`.
- **Costs** shown by any route are Log Hub's own computed tree cost, never the OTEL total; see
  [algorithms/otel-cost-selection.md](algorithms/otel-cost-selection.md) and
  [session-metrics-scope.md](session-metrics-scope.md). **One exception — budgets:** the
  budget / Spend routes, `analytics/budget-burn`, `reports/budget` and the threshold notices
  count each root tree at the **larger** of the hook tree cost and `otel_session_totals`
  (`selectBudgetTreeCostMicros`), so a budget never under-counts; their figures can therefore
  exceed the cost the session list shows. Rules:
  [algorithms/budget-spend-math.md](algorithms/budget-spend-math.md).
- **Gzip of `/api` JSON answers** — `common/json-gzip.ts` (`createJsonGzipMiddleware`,
  registered in `AppModule.configure()` after the security headers) wraps `res.json` on every
  `/api/*` route: every such answer gets `Vary: Accept-Encoding`, and one whose JSON text is at
  least `API_GZIP_MIN_BYTES` (default 8192) goes out with `Content-Encoding: gzip` when the client
  accepts gzip (not `q=0`) and the request is not `HEAD`. ETag / 304 keep working; bodies are
  unchanged once decoded. Answers sent with `@Res()` streams, `res.send`/`res.end` (log parts,
  downloads, static) are not touched. Why not `compression`:
  [static-asset-serving.md](static-asset-serving.md) § 6.
- **SPA and static files** are served by `ServeStaticModule` + a precompressed-static middleware;
  see [static-asset-serving.md](static-asset-serving.md).

### Backward compatibility of hook-facing routes

Installed hooks are upgraded late, so every route a hook calls (`api-key` routes, `GET
/api/v1/model-pricing`, the installer download) is an external contract:

- Only additive changes: new optional query params/fields; an invalid optional param is
  ignored, never a 400 (e.g. `snapshotId`, `okfSnapshotId`). Response shapes for callers that
  omit new params stay unchanged (e.g. un-chunked uploads still get `{ warnings }`).
- A missing route on an older server answers 404, and the hook treats that as "feature off"
  (tool-monitoring config, OTEL realtime, append uploads) — keep that behaviour when adding hook
  features. A new hook-called POST route that an old server would see as unknown must keep its
  bodies under the 512,000-byte global parser limit, or the old server answers 413, not 404.
- A non-validation 400 on `/api/v2/logs` makes the hook stop gzip-compressing, so size errors
  must stay 413 and gzip errors `400 Malformed gzip request body`.
- `POST /api/v1/logs` was removed: hooks older than 1.7.0 get 404 and must be upgraded.
- `POST /api/v2/logs` optional params `contentSha256` (64 lowercase hex, single upload or
  chunk 0; anything else ignored, stored in `upload_queue.content_sha256`, a mismatch fails the
  row with `content-hash-mismatch`) and `uploadFeedback=1`. Only with `uploadFeedback=1` does
  the single-upload, chunk-complete and deleted-session answer carry `failedUploads`
  (`{sessionId, type}[]`, each server-side failure reported once) and the deleted-session
  answer `sessionDeleted: true`. Old hooks send neither and see unchanged shapes.

Compatibility matrix and per-feature history: [hook-api-versioning.md](hook-api-versioning.md).

### Auth flows (summary)

`AUTH_MODE` = `none` | `password` | `password-confirm` | `azure-oauth` | `strict-managed` | `cognito-oauth`
([authorization-and-authentificaiton.md](authorization-and-authentificaiton.md),
[deployment-auth-mode.md](deployment-auth-mode.md), [user-account-flows.md](user-account-flows.md)).
The client reads `GET /api/v1/auth/config` first and renders the matching login UI.

- `none`: `POST identify` (email only, localhost-only), `GET local-check` (installer probe);
  `GET me` auto-identifies a local caller
  (one user → that user; several → id 1; none → 401), unless the request carries
  `X-LogHub-Identify-As` (see Cross-cutting behaviour).
- `password` / `password-confirm`: `signup` (first user becomes admin), `login`, `forgot-password`
  → `reset-password`; `password-confirm` adds `confirm-email` / `resend-confirmation` (60 s
  cooldown shared with the admin "Resend"). Password strength is `PASSWORD_POLICY`
  ([algorithms/password-policy.md](algorithms/password-policy.md)). `change-password` signs out every
  other session.
- `strict-managed`: `login`, `forgot-password` → `reset-password`, `change-password`; **no**
  `signup` / `confirm-email` / `resend-confirmation` (404). Accounts come from the startup admin
  bootstrap (`ADMIN_CONTACT_EMAIL`) and the admin provisioning routes; links carry `purpose=set`
  and live 24 h. Email-sending routes share a 20 / IP / hour limit (`EmailSendRateLimitService`).
- `azure-oauth`: `GET /api/v1/auth/azure` → Microsoft → `GET /api/auth/callback` (outside
  `/api/v1` on purpose: it is the redirect URI registered in Azure). Failures redirect to
  `/#/login?oauthError=1`.
- `cognito-oauth`: `GET /api/v1/auth/cognito` → Cognito hosted UI → `GET
  /api/v1/auth/cognito/callback` (code + PKCE; the registered callback URL). Failures redirect to
  `/#/login?oauthError=<state|token|email|domain|provider|subject|disabled>`. No password routes; the admin is the
  startup-bootstrapped `ADMIN_CONTACT_EMAIL` account. `GET config` adds `cognito: { signInUrl,
  logoutUrl, providerLabel }`; the client navigates to `logoutUrl` after `logout`.
- All modes: `logout`, `me`, `delete-account`; the client pings `GET /api/v1/ping` every 60 s to
  renew the session. A disabled user (`users.disabled_at`) gets `403 {message: 'account_disabled'}`
  from `identify` and password `login`, `?oauthError=disabled` from the Cognito callback (`?oauthError=1` from the Azure one), and their
  existing sessions are rejected by `deserializeUser`.

---

## Controller index

Paths relative to `server/src/`. "Types" = where the request/response types live besides the
controller itself. Several controllers share the `api/v1/repositories` prefix — grep all of them.

| Controller | Prefix | Area | Types / contract family |
|---|---|---|---|
| `health/health.controller.ts` | `/health` | Terminus check, build info | `common/build-info.ts` · `f01` |
| `installer/installer.controller.ts` | `/static` | Hook installer tarball download | — · `f01` |
| `auth/ping.controller.ts` | `/api/v1/ping` | Session keep-alive (204) | — · `f02` |
| `auth/auth.controller.ts` | `/api/v1/auth` | Login, signup, identify, password flows, `me`, `config` | `auth/dto/`, client `models/auth.ts` · `f02`, `f03` |
| `auth/azure/azure-callback.controller.ts` | `/api/auth` | Azure OIDC callback | — · `f03` |
| `auth/cognito/cognito.controller.ts` | `/api/v1/auth/cognito` | `mode:cognito-oauth`: Cognito sign-in start + callback | `auth/cognito/cognito-config.ts` · `f03` |
| `api-keys/api-keys.controller.ts` | `/api/v1/api-keys` | Own API keys CRUD | `api-keys/dto/` · `f04` |
| `vscode-auth/vscode-auth.controller.ts` | `/api/v1/vscode/auth` | VS Code remote sign-in: `POST code` (session), `POST token` (public) | DTOs in the controller · `f04` |
| `pat/personal-access-tokens.controller.ts` | `/api/v1/personal-access-tokens` | `cookie-session`: list, create and revoke own personal access tokens | `pat/pat-tokens.service.ts`, `pat/dto/`, client `models/personal-access-tokens.ts` · `f29` |
| `user-settings/user-settings.controller.ts` | `/api/v1/user-settings` | Per-user key/value store | `user-settings/dto/`, client `models/user-settings.ts` · `f05` |
| `logs/model-pricing.controller.ts` | `/api/v1/model-pricing` | Public price table (hook-facing) | `PublicModelPricingEntry` in the controller · `f22` |
| `ai-tool-versions/ai-tool-versions.controller.ts` | `/api/v1/ai-tool-versions` | Tool release history | `ai-tool-versions.types.ts` · `f22` |
| `logs/logs.controller.ts` | `/api/v1` | `log-echo` (installer key check) | — · `f15` |
| `logs/logs-v2.controller.ts` | `/api/v2` | `POST logs` — the only upload route | in the controller; [upload-queue.md](upload-queue.md) · `f15` |
| `logs/post-turn-analysis/post-turn-analysis.controller.ts` | `/api/v2/post-turn-analysis` | Post-turn gate config (hook) | `post-turn-analysis-response.types.ts` · `f16` |
| `logs/turn-end-cost-advisor/turn-end-cost-advisor.controller.ts` | `/api/v2/turn-end-cost-advisor` | Advisor run submit (hook) | `…/dto/` · `f16` |
| `logs/session-attribution/session-attribution.controller.ts` | `/api/v2/session-attribution` | Attribute values submit (hook) | `…/dto/` · `f16` |
| `logs/okf/okf-facts.controller.ts` | `/api/v2/okf-usage` | KB-access facts for a local skill (hook key) | `logs/okf/okf-usage.types.ts` · `f16` |
| `logs/tool-monitoring/tool-monitoring-hook.controller.ts` | `/api/v2/tool-monitoring` | Monitored-tools config for the hook | `tool-monitoring.types.ts` · `f24` |
| `logs/otel/otel-realtime.controller.ts` | `/api/v2/otel-realtime` | Realtime OTEL batch from the receiver | `OtelRealtimeDto` in the controller · `f25` |
| `logs/repositories.controller.ts` | `/api/v1/repositories` | Repos, settings, hook state, sessions, session logs (+ delta), change surface, session OKF, timeline / work-time analytics, a session's `team-visibility` | `logs/repositories.service.ts`, `logs/dto/`, client `models/repositories.ts` · `f14`, `f17`, `f19`, `f20` |
| `logs/analytics/usage-analytics.controller.ts` | `/api/v1/repositories` | `analytics/{tools,tokens,productivity,active-sessions,claude-versions,budget-burn}` | `usage-analytics.types.ts`, `logs/budgets/budgets.types.ts` · `f20`, `f26` |
| `logs/reports/reports.controller.ts` | `/api/v1/repositories` | `reports/*` (incl. repo `okf-usage`, `budget`) | `logs/reports/*.service.ts`, `logs/budgets/budgets.types.ts` · `f21`, `f26` |
| `logs/budgets/budgets.controller.ts` (`RepositoryBudgetsController`) | `/api/v1/repositories` | `:repoId/budgets*` (CRUD, `events`) and `:repoId/spend*` (Spend tab, `spend/sessions`), personal or `?teamId` | `logs/budgets/budgets.types.ts`, client `viewer/api.ts` · `f26` |
| `logs/budgets/budgets.controller.ts` (`TeamBudgetsController`) | `/api/v1/teams` | `:teamId/budgets*` and `:teamId/spend*` (whole-team scope) | `logs/budgets/budgets.types.ts` · `f26` |
| `logs/budgets/budget-notices.controller.ts` | `/api/v1/budget-notices` | Caller's budget threshold notices (bell tray, banner) and read marking | `logs/budgets/budgets.types.ts` · `f26` |
| `logs/otel/otel-facts.controller.ts` | `/api/v1/repositories` | Repo and session OTEL tabs; session OTEL coverage (`…/sessions/:sessionId/otel-coverage`: same scope as the session tab, but out of scope → 404, not an empty answer) | `logs/otel/otel-facts.types.ts` · `f25` |
| `logs/otel/otel-live.controller.ts` (`OtelLiveController`) | `/api/v1/otel/live` | OTEL Live view: `status` (header entry) and the live tree (`node`, `panel`, `tz`), user-wide | `logs/otel/otel-live.types.ts`, client `models/otel-live.ts` · `f25` |
| `logs/tool-monitoring/tool-monitoring.controller.ts` | `/api/v1/repositories` | Tools/MCP tab config, summary, calls | `tool-monitoring.types.ts` · `f24` |
| `logs/repository-export-import.controller.ts` | `/api/v1/repositories` | Export, import, bootstrap import (background jobs) | inline + `logs/export-import-zip.ts`, client `models/export-import.ts` · `f23` |
| `sessions/sessions.controller.ts` | `/api/v1/sessions` | Retention days, session delete | — · `f18` |
| `secrets/secret-audit.controller.ts` (`SecretRepoController`) | `/api/v1/repositories` | `:repoId/secrets/{report,key-files,ok-marks}` (+ `ok-marks/:markId`), `:repoId/secret-files` (GET / PUT / DELETE), `:repoId/secret-visibility` (PUT, owner only), `:repoId/secret-patterns*` (incl. `test`; writes owner only) | `secrets/secret-audit.types.ts`; [secret-audit.md](secret-audit.md) · `f27` |
| `secrets/secret-audit.controller.ts` (`SecretSessionController`) | `/api/v1/sessions` | `:sessionId/secrets` (session owner only) | `secrets/secret-audit.types.ts` · `f27` |
| `secrets/secret-scan-admin.ts` (`SecretScanAdminController`) | `/api/v1/admin` | `secret-scan` (admin only, counts only) | `SecretScanAdminStatus` in the same file; [secret-audit.md](secret-audit.md) § Admin status · `f27` |
| `secrets/secret-audit.controller.ts` (`SecretTeamController`) | `/api/v1/teams` | `:teamId/secrets/aggregates`, `:teamId/secret-patterns*` (incl. `test`) | `secrets/secret-audit.types.ts` · `f27` |
| `sessions/session-retention.controller.ts` | `/api/v1/admin/retention` | Retention window + age/size series | `RetentionResponse` in the controller · `f18` |
| `teams/teams.controller.ts` | `/api/v1/teams` | Teams, members, disclosure, team repos and their session rules, invitations sent | `teams/dto/`, client `models/teams.ts` · `f10`–`f12` |
| `logs/otel/otel-team-facts.controller.ts` | `/api/v1/teams` | Team OTEL tab | `otel-facts.types.ts` · `f25` |
| `teams/invitations.controller.ts` | `/api/v1/invitations` | Invitations sent and received, respond | `teams/dto/` · `f13` |
| `admin/admin.controller.ts` | `/api/v1/users` | Role change, reset-password link (404 in `strict-managed`) | `admin/dto/` · `f06` |
| `admin/admin-user-provisioning.controller.ts` | `/api/v1/admin/users` | `mode:strict-managed` + `admin`: create user, resend set-password link | `admin/dto/create-admin-user.dto.ts`, `CreateAdminUserResponse` in `admin/admin.service.ts`, client `models/admin.ts` · `f03`, `f06` |
| `admin/admin-panel.controller.ts` | `/api/v1/admin` | Users, auth settings, pending registrations, repos, teams, system info, error logs, upload queue | `admin/*.service.ts`, client `models/admin.ts` · `f06`–`f09` |
| `pat/pat-admin.controller.ts` | `/api/v1/admin` | `admin` + `CookieSessionGuard`: `pat/settings`, `pat/tokens`, `pat/usage`, `users/:id/pat-allowed` | `pat/pat-tokens.service.ts`, `pat/pat-usage-report.service.ts`, client `models/personal-access-tokens.ts` · `f29` |
| `m2m/m2m-status.controller.ts` | `/api/m2m/v1` | M2M token: `status` | `M2mStatus` in the controller · `f28` |
| `m2m/m2m-users.controller.ts` | `/api/m2m/v1/users` | M2M token: list, read, create, disable, enable; no password link, role or email change by design. Same `AdminService` methods as the admin panel, with an empty actor | `M2mUser` in `m2m/m2m-user.ts`, `m2m/dto/` · `f28` |
| `m2m/m2m-api-keys.controller.ts` | `/api/m2m/v1/users/:userId/api-keys` | M2M token: list, issue, rotate (new row and id), revoke; a `vscode` key is 404 | `M2mApiKey` in the controller, `m2m/dto/` · `f28` |
| `m2m/m2m-user-repositories.controller.ts` | `/api/m2m/v1/users/:userId/repositories` | M2M token: list and add the user's own repositories | `M2mUserRepository` in the controller · `f28` |
| `m2m/m2m-teams.controller.ts` | `/api/m2m/v1/teams` | M2M token: list, read, create, rename / access mode, transfer ownership, delete | `M2mTeam` in `m2m/m2m-team.ts`, `m2m/dto/` · `f28` |
| `m2m/m2m-team-members.controller.ts` | `/api/m2m/v1/teams/:teamId/members` | M2M token: list, add (no invitation), flags / disclosure acknowledgement, remove | `M2mMember` in the controller, `m2m/dto/` · `f28` |
| `m2m/m2m-team-repositories.controller.ts` | `/api/m2m/v1/teams/:teamId/repositories` | M2M token: list, link, unlink; no session counts | `M2mTeamRepository` in the controller · `f28` |
| `m2m/m2m-team-settings.controller.ts` | `/api/m2m/v1/teams/:teamId` | M2M token: team budgets, team secret patterns | `m2m/dto/m2m-settings.ts` · `f28` |
| `m2m/m2m-team-repository-settings.controller.ts` | `/api/m2m/v1/teams/:teamId/repositories/:id` | M2M token: settings, session rules, budgets and tool monitoring of a team link | `m2m/dto/m2m-settings.ts` · `f28` |
| `m2m/m2m-user-repository-settings.controller.ts` | `/api/m2m/v1/users/:userId/repositories/:repoId` | M2M token: settings, budgets, tool monitoring, secret patterns, secret files and the public toggle of a user's repository | `m2m/dto/m2m-settings.ts` · `f28` |
| `m2m/m2m-admin.controller.ts` | `/api/v1/admin/m2m` | `admin`: M2M state, on/off switch, paged log | `M2mAdminState` in the controller, `M2mLogPage` in `m2m/m2m-log.service.ts` · `f28` |
| `model-pricing/model-pricing-admin.controller.ts` | `/api/v1/admin/model-pricing` | Admin price table, overrides, fetch/import | `model-pricing/model-pricing.types.ts`, `dto/` · `f22` |
| `log-hub-release/log-hub-release.controller.ts` | `/api/v1/admin/log-hub-release` | `admin`: new Log Hub release badge state (read-only; GitHub fetch runs in the scheduler) | `log-hub-release/log-hub-release.types.ts`, client `models/admin.ts` · `f01` |
| `profiling/profiling.controller.ts` (`TabSummaryController`) | `/api/v1/perf` | Profiling mode: `POST tab-summary`, the browser probe's records | `profiling/dto/tab-summary.dto.ts` · `f01` |
| `profiling/profiling.controller.ts` (`ProfilingAdminController`) | `/api/v1/admin/profiling` | `admin`: whether the profiling mode is on, and its findings | `ProfilingState` in the controller, `profiling/profiling-bridge.ts` · `f01` |

Feature articles own the semantics behind each area: [upload-queue.md](upload-queue.md),
[turn-end-cost-advisor.md](turn-end-cost-advisor.md), [okf-usage.md](okf-usage.md),
[tool-monitoring.md](tool-monitoring.md), [otel-tabs.md](otel-tabs.md),
[session-export-import.md](session-export-import.md), [data-retention.md](data-retention.md),
[system-info-and-cluster.md](system-info-and-cluster.md), [log-subsystem.md](log-subsystem.md),
[model-pricing-research.md](model-pricing-research.md), [claude-version-check.md](claude-version-check.md).

---

## Routes with non-obvious behaviour

Only routes whose behaviour a reader would not guess from the handler name. Everything else:
grep the controller.

**Infra and hook-facing**

- `GET /static/artisyn-hooks-installer.tgz` — excluded from `ServeStaticModule` so the controller
  serves it for any (or no) `?v=`, never a 400. Since FR-28 `?v=` is ignored and nothing is
  written: the "latest hook version" baseline of the hook "outdated" flag is only the bundled
  `installer-version.json` (written by `scripts/build-hooks-installer.js` at build time); a stale
  `latest-hook-version.json` from an older server is ignored. The running server writes nothing
  into the served static dir.
- `GET /health` — public; same shape, but the DB status is cached for 5 s with at most one
  in-flight probe, so polls open no connection each. `GET /health/version` and the static
  `/static/build-info.json` stay public. `/health/version` carries an additive `capabilities`
  list (`SERVER_CAPABILITIES`; `vscode-embed-1` = framing by VS Code, the identity hint and
  `repositories/lookup`; `vscode-remote-1` = VS Code sign-in from another machine; `pat-1` =
  personal access tokens); entries are never removed or renamed. Its `pat: { enabled }` is the server
  switch, at most 10 s old; when the DB fails or is slow, the last known value.
- `/api/v1/personal-access-tokens` — own tokens. `GET` also says why tokens cannot be used
  (`availability.state`). `POST` answers the value once; 403 `pat_disabled` / `pat_user_not_allowed`, 400
  `expiry_in_past` / `pat_lifetime_exceeded` (also for `expiresAt: null` while a maximum is set), 409
  `pat_name_taken` (names are unique among the user's tokens that are not revoked). `DELETE :id` works
  also while tokens are off; repeating it is 204; another user's token is 404.
- `/api/v1/admin/pat/*` — `PUT settings`: 409 `pat_forced_off` when turning on against
  `PAT_ENABLED=false`, 400 `pat_max_lifetime_above_env`. `GET tokens`: newest first, paged by `cursor`.
  `GET usage`: hourly buckets, hours without requests left out; `from` is moved up to the start of the
  retention period. `PUT /api/v1/admin/users/:id/pat-allowed` sets the user's switch, which
  `GET /api/v1/admin/users` returns as `patAllowed`.
- `POST /api/v1/vscode/auth/code` — `SessionAuthGuard`, a browser session only (a VS Code token →
  403). Body `{codeChallenge (S256, 43 chars), redirectUri, clientName?}`; `redirectUri` must be
  `http://127.0.0.1|localhost|[::1]:<port>/…`, `vscode://tsyplakov-labs.artisyn-log-hub/…` (and the forks'
  schemes) or `urn:loghub:paste` → 400 otherwise. Answers `{code, expiresInSeconds: 300}`. The code
  is stateless: `v1.<payload>.<HMAC-SHA256 with SESSION_SECRET>` (user, challenge, redirect, client
  name, nonce, expiry), so any worker checks it; no DB write.
- `POST /api/v1/vscode/auth/token` — public. `{code, codeVerifier, redirectUri}` → creates an
  `api_keys` row of kind `vscode` named `VS Code · <client> · <nonce>` and answers `{token, keyId,
  keyName, email}`. The name carries the code's nonce and `(user_id, name)` is unique, so a second
  exchange of the same code fails. Any mismatch (signature, expiry, redirect, verifier, disabled
  user, reused code) → 400 `invalid, expired or already used sign-in code`, counted by the
  failed-key throttle (429 over the limit). Code: `vscode-auth/`.
- `GET /api/v1/model-pricing` — **public** so the hook can price sessions locally; hook-facing, so
  its shape only grows (optional `asOf=YYYY-MM-DD`).
- `POST /api/v1/log-echo` — the installer's API-key check; must keep answering 200.
- `POST /api/v1/api-keys` creates a **format-2** key `<slug(6)>-<partA(26)>-<partB(26)>`;
  `GET /api/v1/api-keys` items carry `formatVersion: 1 | 2` and `kind: 'hook' | 'vscode'` (migration 0115; the UI only marks format-1 keys as
  "old format"; there is no rotate route — a user who wants a format-2 key generates a new one and
  revokes the old). Validation: three dash parts → format 2 (lookup by
  slug, constant-time salted SHA3-256 of partB, argon2id of partA only after that matched);
  anything else → the unchanged format-1 path. A server older than the format refuses format-2
  keys (rollback limit, in the release notes). Code: `api-keys/api-key.util.ts`,
  `api-keys.service.ts`; cache entries expire after `API_KEY_CACHE_TTL_SECONDS` and re-check the
  row by id (revoked, expiry, user disabled), never with a hash compare.
- `POST /api/v2/logs` — only stages the raw body into `upload_queue`; parsing happens later in
  the scheduler, so a 200 does not mean the session is visible yet. A session that is itself, or
  under an ancestor, deleted (`SessionTombstoneService`) gets 201 `{complete:true, warnings}`
  with nothing staged — checked on a single upload, chunk 0 and a later chunk of an unstaged
  upload, like the foreign-session path. Chunk / snapshot params and
  responses: [hook-api-versioning.md](hook-api-versioning.md), [upload-queue.md](upload-queue.md).
  Metadata 400s (FR-10, `logs/upload-metadata.ts`, message names the field): `type` outside
  `artisyn | claude | claude-subagent | claude-otel | tool-calls`, `sessionId` not matching
  `^[A-Za-z0-9._:@-]{1,255}$`, a non-UUID `uploadId`. Every released hook passes them.
- `POST /api/v2/logs/append` — hook `3.3.0`+: stages only the new lines of a `claude` /
  `claude-subagent` transcript with a required `startLine` (0-based record index); same params as
  a non-chunked `POST /api/v2/logs` otherwise, same answers. Its own 400s: other `type`s
  (`Append is supported only for claude and claude-subagent logs`), missing or non-`^\d{1,9}$`
  `startLine`. A delta that does not continue the stored log is never a synchronous error — the
  worker fails it as `upload-full`, reported once via `failedUploads`. On an older server the
  route answers 404 (or 413 for a body over the 512,000-byte global parser limit) and the hook
  falls back to the full upload: [hook-api-versioning.md](hook-api-versioning.md),
  [upload-queue.md](upload-queue.md) § "Append rows".
- `POST /api/v2/turn-end-cost-advisor` answers `applied:false` before the session is ingested;
  `POST /api/v2/session-attribution` applies only a newer `promptWatermark`.
- `POST /api/v2/otel-realtime` — 409 for a session of another user, `ignored:'deleted'` for a
  deleted one.

**Auth**

- `GET /api/auth/callback` sits outside `/api/v1` on purpose: it is the redirect URI registered
  in Azure. Failures redirect to `/#/login?oauthError=1`.
- `GET /api/v1/auth/cognito` signs state, nonce and the PKCE verifier into the `lh_cognito_tx`
  cookie (HMAC with the session secret, 10 min, `HttpOnly`, `SameSite=Lax`,
  `Path=/api/v1/auth/cognito`, Secure on Secure requests; `auth/cognito/cognito-tx-cookie.ts`) and
  302s. It writes no `auth_sessions` row and nothing to `req.session` (FR-30). The callback reads
  and clears the cookie first and refuses a missing, expired or forged one (`state`) before the
  token call; then the provider allow-list and domain binding (`provider`, records
  `cognito_provider_refused`), the email claim (`email`), the domain allow-list (`domain`), the
  `iss`+`sub` binding (`subject`, logs `cognito_subject_mismatch`) and `disabled`. An OAuth
  `error` value is logged only through the OAuth error-code allow-list (`other` otherwise).
  Both routes are Invariant-1 exceptions in the `security-check` skill.
- `GET /api/v1/auth/me` (and every `generatePublicProfile` response) and the admin users list carry
  `display_name: string | null` (additive; set only by Cognito sign-in).
- `POST /api/v1/auth/delete-account` requires `{confirm:'delete'}` and 400s for the last admin.

**Repositories and sessions** (all `session`; access per the rules above)

- `GET /api/v1/repositories/lookup?repo=<raw>` — the VS Code extension maps a folder's raw repo
  value (git remote or absolute root path, as the hook sends it) to `{repoId: number | null}`.
  The ingest identity rule (local path → `toLocalRepoIdentity(caller email, raw)`, else
  `normalizeRepoUrl`) and the list route's visibility (owned, or linked to the caller's logs);
  the caller's own row wins. Missing `repo` → 400. Declared before `:repoId`.
- `DELETE /api/v1/repositories/:repoId` — the owner removes the repository from their own list
  (Settings › Maintenance, personal view only; no `teamId`, 404 unless the caller owns the row).
  `RepositoryRemovalService.removeForUser`: when another user still has a `repositories` row of
  the URL, only the caller's share goes — their rows of the URL, every log linked to them, every
  log of theirs linked to any row of the URL, the whole session family of each, their tombstones
  and personal budgets of the URL; team links and the other users' data stay
  (`{ removed: 'own-data' }`). Nobody else → the whole repository goes exactly as the admin's
  `DELETE /admin/repos/:id` (`removeByUrlInTx`, shared) → `{ removed: 'repository' }`. Hard
  delete, no recovery; a hook still installed there re-creates the repository on its next upload.

- `GET …/sessions/:sessionId/logs` and `…/logs/delta` share one access chain
  (`logs/session-logs-access.ts`, owner-only rule). The delta route (Session Map poll) takes an
  opaque `cursor`: absent / invalid / oversized → full snapshot; next cursor `''` when too long;
  `workflows: null` means unchanged; `{reload:true}` when the stored logs no longer extend the
  cursor. Types: `logs/dto/session-logs-delta.dto.ts`. `/logs` and the non-reload delta answers
  are streamed under the per-worker `LogStreamLimiter`; a failure after the first byte destroys
  the socket.
- `GET …/sessions/:sessionId/logs/parts` (the viewer's manifest of the tree's stored log blobs,
  one per `logs` row with a body, each with a revision `rev`, plus the `/logs` small figures,
  `derivedLagging`, and the root's OTEL `liveness` with `serverTime` for the Session Map) and `GET …/logs/parts/:partSessionId/:logType` (one blob's body, a JSON array,
  `?rev=` only a cache-buster) use the same access chain; the manifest answers 422 like `/logs`
  for a NULL root claude body. The part route answers 400 for a `logType` other than
  `claude` / `artisyn` / `claude-subagent`, 404 `Session log part not found` for a part outside the
  tree, 304 on a matching `If-None-Match` (no body read, no stream permit), and serves the stored
  gzip copy with `Content-Encoding: gzip` when it is valid and accepted. A disposable disk cache
  (`logs/part-cache/`) sits behind the part route: a hit checks only the row's revision in the DB
  and streams the cached gzip file; a miss reads the DB as before and fills the cache afterwards.
  Headers, ETag, 304 and the stream permit are the same either way. Logic:
  `logs/session-log-parts.service.ts`; types: `logs/dto/session-log-parts.dto.ts`; details in
  `session-log-view.md` ("The parts API") and [session-part-cache.md](session-part-cache.md).
- **Session tags** (2026-11-24 otel-session-tags; storage `session_tags`, always on the root
  session). `GET …/session-tags/values` (discovery: `?teamId`, `startDate`+`endDate` together,
  `branch` with `''` = no branch, `userEmail`) answers
  `{ tags: { [key]: { value, sessionCount }[] }, noisyKeys }` over the root sessions in scope the
  caller may open — same repo access and team visible-users row filter as
  `session-attribution/values`; a key is noisy when one session in scope has more than 10 values
  of it. The legacy `GET …/contexts` keeps its `{ key, value }[]` shape but is now read from
  `session_tags` under the same scope and row filter (all-time without a period), so a team
  member no longer sees pairs of sessions they cannot open; `GET …/sessions/:sessionId/contexts`
  reads the session's root tags. Session list rows and the session detail (`/logs`, `/logs/parts`)
  carry `tags` (a sub-agent gets its root's; deduped across sources, `otel` wins), the detail
  also `tagNoise`. `sessions` and `sessions/branches` accept repeatable `tag=<key>[:<value>]`
  (AND across keys, OR within a key, 400 on an empty key; helper `logs/tag-filter.sql.ts`).
- `GET …/sessions/:sessionId/team-visibility` (web client only, no PAT) explains the session rules for
  the session's root: one entry per filtered link of a team the caller **owns or manages**, else `[]`,
  also for the session's owner. Access is that of the other session routes (404). The optional `teamId`
  decides access only and does not narrow the entries, so `visible: false` is seen only in the
  personal view or in another team's view. Each entry also has the link's policy, all its rules with
  `matched`, and the OTEL tags they are checked against.
- `GET …/sessions/export-scope` (statistics export) is repo owner or team owner / manager and
  bypasses the team access mode.
- `PUT …/settings/team` is team owner or manager only; both settings PUTs trigger a recompute, except when
  the stored and new config differ only in the `okf` section. That section (the former OKF
  thresholds) is no longer used since 2026-11-21: a PUT body's `config.okf` is never validated
  and never stored — the save keeps the `okf` the stored row already has (or none), and answers
  200 either way. The settings responses no longer carry `okfDefaults` / `okfFixedLimits`.
- `GET …/hook-state` answers 404 when the repo never reported hook state.
- Each `reports/X` that mirrors an `analytics/X` returns a byte-identical body (same service), except
  `reports/tool-analytics` (`analytics/tools` without `activity` and `activityBuckets`).
- `GET …/reports/okf-usage` (repo OKF tab) shares the scope and the 403 of `harness-usage`
  (`resolveUsageScope`); `GET …/sessions/:sessionId/okf-usage` (session OKF tab) the scope and
  403 of the change-surface session routes, and answers the empty response for a session outside
  the scope. Both return the same `OkfUsageResponse`, apply the OKF team filter under `?teamId`
  and are read-only ([okf-usage.md](okf-usage.md)).
- **Effort level** (task `2026-12-11-effort-level-per-call`; every change additive or opt-in,
  old clients get unchanged bodies; storage and split rule in
  [llm-call-math.md](llm-call-math.md) § 2 "Per-effort-level split"):
  - **New** `GET …/sessions/:sessionId/effort` — same scope / 403 as the session `okf-usage`
    route (`resolveChangeSurfaceSessionScope`), empty answer outside the scope. Returns
    `SessionEffortResponse` (`logs/session-effort.service.ts`): `total`, `dominantEffort`,
    `levels[]` (lead / subagents / total parts per level), `models[]` (model × level) and
    `aboveDefault` (shares and streams, or null). Read only from `session_effort_costs`,
    `session_costs` and the root's OTEL calls — never transcripts. Contract `f17`.
  - `GET …/sessions` rows gain `effortMix[]` and `dominantEffort`.
  - `GET …/analytics/timeline`: `groupBy=effort` (one row per (session, level), additive metrics
    split per call, `sessionCountNonAdditive: true`; allowed together with the filter) and a
    repeatable `effort=<level|none>` filter on the dominant level (blank value → 400).
  - `split=effort` on `reports/executive-summary`, `R|T/spend`, `reports/budget`, the OTEL facts
    routes (plus `stackBy=model_effort`) and `/api/v1/otel/live`; `spend/sessions` takes
    `effort=` with `slice=model` only. Details: [budgets.md](budgets.md),
    [executive-summary-report.md](executive-summary-report.md), [otel-tabs.md](otel-tabs.md).
- **Removed 2026-11-21** (answer 404 now): `GET …/reports/okf-usage/article` (per-article
  drill-down) and `GET …/sessions/:sessionId/okf-usage/trail` (agent trail).
- Export/import: jobs answer `202 { jobId }` and are polled; uploads are `multipart/form-data`
  field `file`; 422 invalid archive, 409 `{ conflicts[] }`; the download leaves the job in place
  (no GET mutates). `bootstrap-import/*` has no target repo and is scoped by user.

**Teams**

- Guards: `PATCH :teamId`, `PATCH` / `DELETE :teamId/members/:userId` and the team-repo add /
  unlink / remove are `team-manager` (owner or manager); `DELETE :teamId` and
  `POST :teamId/transfer` are `team-owner` (a manager gets 403); `GET :teamId/invitations` is
  `team-manager-404`; `POST` / `DELETE :teamId/invitations…` are `team-member` with the role check
  in `TeamsService` (invite: owner, manager or `canInvite`; cancel: owner or manager).
- `PATCH` / `DELETE :teamId/members/:userId` by a manager on the owner's row → 403;
  `DELETE :teamId/members/:ownerId` by the owner → 400 "Owner cannot leave the team. Transfer
  ownership first." (the caller is passed to `updateMember` / `removeMember`).
- `GET /api/v1/teams/:teamId/invitations` (added 2026-12-09) lists the team's pending
  invitations, same item shape as `GET /api/v1/invitations` (incl. `hasTrainer`); others 404.
- `PATCH /api/v1/teams/:teamId` → 409 when switching to `transparent` with members.
- `POST /api/v1/teams/:teamId/leave` is only `session`-guarded; an owner gets 400 (transfer first).
- `POST /api/v1/teams/:teamId/invitations` → 404 `user_not_registered` unless `force: true`
  (in `strict-managed` `force` is ignored, so an unknown email is always 404);
  accepting (`PATCH /api/v1/invitations/:invId`) requires `acknowledgedAccessMode` = the live mode.
- `DELETE …/repositories/:repoId/link` and `DELETE …/repositories/:repoId` both **unlink only**
  (FR-4): the `team_repositories` row and its team-scoped config and budgets (FK cascade) go; no `repositories`, `logs`, `sessions`, tag or part-cache data of any user is
  removed. Purging stays with the owner's own repository delete and the admin repo tools.
- `POST /api/v1/teams/:teamId/repositories` → **409** with a message when no current member owns a
  `repositories` row with that normalized URL (`toTeamRepoUrl`, FR-3); the repository import is
  the one path that links without that check.
- `GET /api/v1/teams/:teamId/repositories` `sessionCount` counts the sessions of current members
  on the URL, without those hidden by the link's session rules. Every member gets `sessionRules`
  (`defaultPolicy`, `rules`, `status`: `applied` / `applying` / `failed`).
- **Session rules** (`team-manager`: a plain member 403, others 404; web client only, no PAT;
  [team-session-rules.md](team-session-rules.md)):
  - `PUT :teamId/repositories/:linkId/session-rules` replaces the policy and all rules, 200 with the
    stored ones; equal ones change nothing. Invalid expression: 400 with `ruleIndex` (0-based place in
    `rules`) and `position` (0-based character offset). `:linkId` is the `team_repositories` id.
  - `POST …/session-rules/preview` (200, saves nothing): `{ total, visible, visibleUntagged }` of the
    last 30 days; the same 400.
  - `GET …/session-rules/tag-values`: OTEL tags of all current members' sessions, the saved rules
    ignored, plus what Log Hub never stores (`ignoredKeyPrefixes`, `maxKeyLength`, `maxValueLength`).
- `GET /api/v1/teams/:teamId/otel/facts` is only `session`-guarded; membership and
  `analyticsAllowed` are checked in the handler.

**Budgets and Spend** (`session`; access per **Budgets: owner-or-manager** above)

- `POST …/budgets` → 400 on invalid input (period, amount, thresholds, `timeZone`), **409** when
  the scope already has a budget of that period; `PUT` / `DELETE …/budgets/:budgetId` → 404 for
  an id outside the route's scope. Every change writes a `budget_events` row in the same
  transaction; the event log (`…/budgets/events`, paged by `before` id) keeps rows of deleted
  budgets (`budgetDeleted: true`). `budgets/events` and `spend/sessions` are declared before
  their parametric siblings.
- `GET …/spend` never 403s a member: without `analyticsAllowed` it answers `restricted: true`
  with the caller's own spend and only the budgets that own spend exceeds (no daily / slices /
  costly sessions). Its numbers are caller-independent otherwise — the Spend tab, the report,
  the burn view and the notices agree.
- `GET /api/v1/budget-notices` lists only the caller's own recipient rows; it never marks
  anything read. Read marking is **POST only** — `POST /api/v1/budget-notices/read` with
  `{ids: number[]}` (≤ 100 positive integers) or `{all: true}`, 200 `{unreadCount}`; ids of other
  users' notices match nothing. The notices themselves are written by the background threshold
  job (`BudgetThresholdScheduler`), never by a request.

**Secret audit** (`session`; [secret-audit.md](secret-audit.md) § API)

- The repository routes take `?teamId` (`assertRepoAccess`, 404), but every detail — masks,
  locations, session links, OK marks — comes only from the **caller's own** sessions of the
  repository URL. Other people appear only as `others: {people, sessions}` per secret, and only
  people who share a team (any access mode) with the caller that links the URL. Admin gets no
  bypass anywhere.
- `GET …/secrets/report` lists only secrets with an open occurrence; OK findings are counted in
  `okCount`. OK is computed at read time from `secret_ok_marks`: a `secret` mark covers its
  fingerprint only in the sources it was marked for, so a new source re-opens it.
- `POST …/secrets/ok-marks` → 404 when the finding / secret / path is not in the caller's own
  sessions of the repo; re-marking a secret widens the existing mark's sources (no second row).
- `PUT` / `DELETE …/secret-files` are owner-only (like `settings/user`) and mark the repo's
  transcripts for re-scan. `GET` answers the custom list or the default from the owner's newest
  `denyReadRules` (`source`); a non-owner team member sees only the `project` entries.
- `…/secret-patterns` (repository key formats): `GET` for anyone with repository access, with
  `canEdit`; the writes and `test` are owner-only (the repository is resolved without `teamId`).
- `GET /api/v1/sessions/:sessionId/secrets` covers the session tree (sub-agents included) and
  answers 404 to anyone but the session owner.
- `GET /api/v1/teams/:teamId/secrets/aggregates` → 200 with `perPerson` to the team owner and
  managers in both access modes; other members get the aggregates without `perPerson` in a
  `transparent` team and 404 in a `restricted` one (`TeamAccessGuard` first: non-member / admin
  404).
- Team pattern writes (`SecretPatternOwnerGuard` = `TeamManagerOrNotFoundGuard`: owner or
  manager, any other member gets the same 404 an outsider gets — the secret audit never answers 403) answer `400 {message, error, results}` when
  the safety check or an example fails (the global exception filter passes `results` through);
  every change bumps the team's pattern version and marks the team's transcripts for re-scan.
  `secret-patterns/test` is a dry run (200 `{ok, error?, results}`) declared before
  `:patternId`.

**OTEL Live** (`session`; [otel-tabs.md](otel-tabs.md) § "Live view")

- `GET /api/v1/otel/live/status` and `GET /api/v1/otel/live` take no repository or team id: they
  cover the caller's own (No team) sessions plus every team the caller belongs to. A session hidden by
  the session rules of all these teams is under No team. They
  **row-filter and never 403** — a team whose analytics the caller may not see is shown with only
  the caller's own sessions (`restricted: true`), and a well-formed `node` / `panel` key the caller
  cannot see, or one without data, answers 200 with `selected: 'home'`. Only a malformed key
  (or one over 320 chars) or an unknown `tz` is a 400. `status` is declared before `@Get()`.

**Admin** (rows are metadata only and link to no session data)

- `POST /api/v1/admin/users/:id/delete` is a POST because it carries a body (`confirmEmail`).
- **Admin user provisioning** (`admin/admin-user-provisioning.controller.ts`, `strict-managed`
  only): `POST /api/v1/admin/users` (create a password-less user + email a 24 h set-password
  link; 201, 400 `email_domain_not_allowed` / `team_not_found`, 409 `email_already_registered`,
  429) and `POST /api/v1/admin/users/:id/password-link` (resend; 200 `{ email_delivery }`, 404
  `user_not_found`, 409 `password_already_set` / `not_a_provisioned_account`, 429 +
  `Retry-After`). Guard order: class
  `@UseGuards(AuthModeGuard, SessionAuthGuard, AdminGuard)` with method
  `@AllowedAuthModes('strict-managed')`, so `AuthModeGuard` runs **first** and in every other mode
  each caller — anonymous, user or admin — gets **404**, never 401/403. It is a separate
  controller so `admin-panel.controller.ts` keeps its own guards. Both count against the
  calling admin's 100 emails / hour (keyed by admin user id, not IP). Flows: [user-account-flows.md](user-account-flows.md#set-password-links-strict-managed).
- `GET /api/v1/admin/users` rows carry `passwordSet`, `imported` and `passwordLinkSentAt` in
  every mode, and `disabledAt`, `disabledBy: {id, email} | null` and `idpBound` (additive fields).
- `POST /api/v1/admin/users/:id/disable` → 204 (409 for self or the last active admin, 404
  unknown): sets `disabled_at` / `disabled_by`, deletes the user's sessions
  (`deleteAllSessionsForUser`), drops their keys from the key cache on every worker (IPC; other
  tasks after `API_KEY_CACHE_TTL_SECONDS`) and logs `user_disabled`. Data is kept.
  `POST …/:id/enable` → 204 clears it (`user_enabled`); the keys work again.
  `POST …/:id/clear-identity-binding` → 204 clears `idp_issuer` / `idp_subject`
  (`idp_binding_cleared`) so the next Cognito sign-in binds again.
- `PATCH /api/v1/admin/users/:id/email` (`AdminService.renameUserEmail()`) retires the user's
  outstanding reset and confirmation links in every mode; in `strict-managed` it also applies the
  domain allow-list and clears `email_confirmed_at`. It answers **409** with a reason in
  `azure-oauth` and `cognito-oauth`, for the acting admin's own account and when the new email is
  the acting admin's; every rename deletes the renamed user's sessions and logs `email_renamed`
  (FR-12).
- Account events are one masked app-log line each through `logSecurityEvent()`
  (`common/security-event-log.ts`); nothing is stored in the DB. Kinds: `user_disabled`,
  `user_enabled`, `email_renamed`, `cognito_provider_refused`, `cognito_subject_mismatch`,
  `idp_binding_cleared`.
- `GET /api/v1/auth/config` carries `passwordRequirement` (the active `PASSWORD_POLICY` rule) in
  the password modes (additive field). `POST /api/v1/auth/forgot-password` answers 200
  `{ email_delivery: 'sent' }` also during the per-account cooldown (no 429 that would reveal
  the account); only the per-IP limits still answer 429.
- `POST /api/v1/users/:userId/reset-password-link` (legacy admin-generated link) has method-level
  `@AllowedAuthModes('none', 'password', 'password-confirm', 'azure-oauth')` +
  `@UseGuards(AuthModeGuard)`. Class guards run first, so in `strict-managed` and `cognito-oauth`
  an admin gets 404 while a non-admin still gets 401/403. The admin pending-registration routes
  (`GET admin/auth/pending-registrations`, `POST …/:id/resend`, `DELETE …/:id`) are gated the same
  way (404 in `strict-managed` and `cognito-oauth`).
- `GET /api/v1/admin/retention` is `admin-or-team-owner`, not `admin`.
- `GET /api/v1/admin/system` carries `partCache` (additive; `PartCacheView` in
  `logs/part-cache/part-cache.types.ts`): config, the last sweep's figures read from the cache's
  state file (the request never scans the folder) and `removedByDataDeletion`, which counts only
  the answering worker since its start. The contract row `F01-admin-system` pins only the status;
  the shape is asserted in `@S-ADM-01`. See [session-part-cache.md](session-part-cache.md).
- The same answer carries `logBlocksMigration` (additive): `moved` (all bodies in blocks, new uploads
  included), `remaining` (the failed ones included), `failed`, `lastError`, `finishedAt` (null while
  bodies remain). See `LogBlocksMigrationService` in [upload-queue.md](upload-queue.md).
- Model pricing: model ids contain `/`, so `PUT …/model-pricing/price` and `…/override` carry the
  id in the body; `fetch-anthropic` never answers an HTTP error (`{ result }`), while
  `import-openrouter` answers 502 on a fetch failure; an override over a future row → 409.

**Profiling mode** (`profiling/`; on when the preload `server/profiling/probe.cjs` has published
`globalThis.__loghubProfiling` — the server reads the mode nowhere else)

- `POST /api/v1/perf/tab-summary` — any logged-in user; 204. With the mode off 404 for any body that
  fits the limit. Unknown fields are dropped, and so is a request whose `route` is not an
  `<METHOD> /api/…` template or has a UUID or all-digit segment; other malformed bodies → 400.
- `GET /api/v1/admin/profiling` answers 200 also with the mode off: `{ enabled: false, findings: [] }`.
- With the mode on, `profiling/tab-probe.middleware.ts` serves `/profiling/tab-probe.js` and adds its
  script tag to `index.html` on `/`, `/index.html` and the SPA fallback (which with the installed
  `@nestjs/serve-static` answers only paths that start with `//`), uncompressed and `no-store`.
  With the mode off the middleware is not registered, so `/profiling/tab-probe.js` is 404 like any
  unknown path. API answers carry `X-Loghub-Route: <route template>` (set by the probe).

## Removed routes

- `POST /api/v1/logs` — removed; answers 404 (hooks < 1.7.0). Use `POST /api/v2/logs`.
