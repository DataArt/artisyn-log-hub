---
type: "Research"
title: "GET route audit for the PAT allowlist"
---

**Verdict:** the proposed set holds up. No route under the allowed prefixes writes to the DB, returns a credential, needs admin, is SSE, or uses a one-time ticket. I recommend adding 2 routes, dropping 2, and enforcing per handler instead of per path prefix. The real risk is the raw-log stream limiter (4a).

**How I checked**
- A TypeScript AST script read every `@Controller` / `@Get` / `@Sse` / `@All` / `@Head`. A second script followed each GET handler's calls through `server/src`, looking for ORM/SQL writes, fs writes, `fetch`, cookies and `logIn`.
- I cross-checked against the contract registry: 106 of 120 GET routes appear there as literal `route:` strings. The other 14 seem to use constants. I confirmed most of those by grep, not every one.
- `ce` got one query only. I did not refresh its index because that writes into the repo.

File paths are relative to `server/src/`.

## 1. Counts
- 120 GET handlers in total. No `@Sse`, `@All` or `@Head`.
- Proposed set: **86 allowed, 34 refused**.
- With my changes (section 5) it is still 86: +2, −2.

## 2. Allowed routes (86)
Response type: **N** = explicit named type, **L** = explicit inline literal, **I** = inferred object, **V** = void, written through `@Res`.
`R` = `/api/v1/repositories`, `T` = `/api/v1/teams`, `S` = `R/:repoId/sessions/:sessionId`.

**RepositoriesController, 26** (`logs/repositories.controller.ts`)

| Path | Handler:line | Type |
|---|---|---|
| R | listMyRepositories:472 | I |
| R/lookup | lookupRepository:512 | L |
| R/hooks | listHookRepositories:564 | N |
| R/:repoId | getRepository:594 | I |
| R/:repoId/hook-state | getRepositoryHookState:572 | N |
| R/:repoId/settings | getRepoSettings:641 | N |
| R/:repoId/summary | getRepositorySummary:1957 | I |
| R/:repoId/contexts | getRepositoryContexts:1554 | I |
| R/:repoId/session-attribution/values | getSessionAttributionValues:1416 | N |
| R/:repoId/session-tags/values | getSessionTagValues:1526 | N |
| R/:repoId/sessions | getRepositorySessions:692 | I |
| R/:repoId/sessions/ids | getRepositorySessionIds:1147 | N |
| R/:repoId/sessions/branches | getRepositorySessionBranches:1220 | I |
| R/:repoId/sessions/export-scope | getSessionsExportScope:2492 | I |
| S/contexts | getSessionContexts:1637 | I |
| S/change-surface | getSessionChangeSurface:1718 | N |
| S/change-surface/files | getSessionChangeSurfaceFiles:1746 | L |
| S/okf-usage | getSessionOkfUsage:1784 | N |
| S/effort | getSessionEffort:1816 | N |
| S/logs | getSessionLogs:2064 | V |
| S/logs/delta | getSessionLogsDelta:2017 | V |
| S/logs/parts | getSessionLogParts:2101 | N |
| S/logs/parts/:partSessionId/:logType | getSessionLogPart:2130 | V |
| R/:repoId/analytics/timeline | getAnalyticsTimeline:2575 | N |
| R/:repoId/analytics/change-surface | getAnalyticsChangeSurface:3388 | N |
| R/:repoId/analytics/work-time | getAnalyticsWorkTime:3571 | N |

**UsageAnalyticsController, 6, all N** (`logs/analytics/usage-analytics.controller.ts`), `R/:repoId/analytics/…`
- tools — getToolAnalytics:71
- tokens — getTokenAnalytics:95
- productivity — getProductivityAnalytics:119
- active-sessions — getActiveSessions:143
- claude-versions — getClaudeVersionUsage:172
- budget-burn — getBudgetBurn:202

**ReportsController, 13, all N** (`logs/reports/reports.controller.ts`), `R/:repoId/reports/…`
- executive-summary — getExecutiveSummary:141
- cache-read-ratio — getCacheReadRatio:219
- harness-usage — getHarnessUsageReport:329
- okf-usage — getOkfUsageReport:387
- change-surface — getChangeSurfaceReport:423
- attribution-breakdown — getAttributionBreakdownReport:477
- attribution-usage — getAttributionUsageReport:557
- tool-analytics — getToolAnalyticsReport:636
- token-usage — getTokenUsageReport:660
- productivity-counters — getProductivityCountersReport:684
- active-sessions — getActiveSessionsReport:708
- claude-versions — getClaudeVersionUsageReport:737
- budget — getBudgetReport:766

**RepositoryExportImportController, 5** (`logs/repository-export-import.controller.ts`)
- R/bootstrap-import/:jobId/status — getBootstrapImportStatus:211 — N (intersected with a literal)
- R/:repoId/export-import/scope — getScopeSummary:232 — I
- R/:repoId/export/:jobId/status — getExportStatus:306 — N
- R/:repoId/export/:jobId/download — downloadExport:316 — V (zip)
- R/:repoId/import/:jobId/status — getImportStatus:483 — N

**Budgets, 8, all N** (`logs/budgets/budgets.controller.ts`)
- RepositoryBudgetsController, `R/:repoId/…`: budgets — listBudgets:185; budgets/events — listBudgetEvents:194; spend/sessions — getSpendSessions:247; spend — getSpend:258
- TeamBudgetsController, `T/:teamId/…`: the same four at :287, :295, :344, :354

**OTEL, 6, all N** (`logs/otel/`)
- OtelFactsController (`otel-facts.controller.ts`): R/:repoId/otel/facts — getRepoOtelFacts:260; S/otel — getSessionOtel:284; S/otel-coverage — getSessionOtelCoverage:309
- OtelTeamFactsController (`otel-team-facts.controller.ts`): T/:teamId/otel/facts — getTeamOtelFacts:98
- OtelLiveController (`otel-live.controller.ts`): /api/v1/otel/live/status — getStatus:49; /api/v1/otel/live — getLive:54

**ToolMonitoringController, 4, all N** (`logs/tool-monitoring/tool-monitoring.controller.ts`), `R/:repoId/tool-monitoring/…`
- config — getConfig:214
- summary — getSummary:250
- calls — getCalls:312
- calls/:usageId/:callId — getCallDetail:373

**Secret audit, 8, all N** (`secrets/secret-audit.controller.ts`)
- SecretRepoController, `R/:repoId/…`: secrets/report — report:64; secrets/key-files — keyFiles:80; secrets/ok-marks — listOkMarks:96; secret-files — getSecretFiles:144; secret-patterns — listRepoPatterns:198
- SecretSessionController: /api/v1/sessions/:sessionId/secrets — sessionSecrets:269
- SecretTeamController: T/:teamId/secrets/aggregates — aggregates:294; T/:teamId/secret-patterns — listPatterns:308

**TeamsController, 6, all I** (`teams/teams.controller.ts`)
- T — listTeams:46
- T/pending-disclosures — listPendingDisclosures:57
- T/:teamId — getTeam:64
- T/:teamId/members — getMembers:87
- T/:teamId/repositories — getTeamRepositories:167
- T/:teamId/invitations — listTeamInvitations:210

**Single routes, 4**
- /api/v1/sessions/retention-days — `sessions/sessions.controller.ts:31` — L
- /api/v1/model-pricing — `logs/model-pricing.controller.ts:75` — N, no guard (public)
- /api/v1/ai-tool-versions/:toolName — `ai-tool-versions/ai-tool-versions.controller.ts:20` — N
- /api/v1/auth/me — `auth/auth.controller.ts:337` — I

**What this means for OpenAPI**
- 66 explicit types (3 of them inline literals), 16 inferred, 4 void. Inferred: Repositories 8, Teams 6, Export 1, Auth 1.
- `package.json` has no swagger, zod or typebox. The named types I opened are TS interfaces, so a runtime or plugin scan of classes has nothing to read. Schemas need a TS-type-to-JSON-schema step or hand-written ones.
- **No GET uses a class-validator DTO.** `class-validator` is a dependency, but GET params are plain `@Query('x')` with `ParseIntPipe` and hand parsing.
- The OTEL routes take `@Query() raw: Record<string, unknown>` (`logs/otel/otel-facts.controller.ts:78`), so their parameters are not in any signature. Spend uses plain interfaces (`logs/budgets/budgets.controller.ts:50`, `:60`).

## 3. Refused routes (34)
- **/api/v1/admin/*, 16** (owner decision): retention, repos, system, error-logs, upload-queue, upload-queue/stats, upload-queue/:id/file, logs-archive, teams, teams/:teamId/members, auth, auth/pending-registrations, users, model-pricing, log-hub-release, secret-scan.
- **Sign-in flow, 6:** auth/config, auth/local-check, auth/azure, /api/auth/callback, auth/cognito, auth/cognito/callback. The last four change session, cookie or account state.
- **/api/v2, 3** (hook API key only): okf-usage/facts, tool-monitoring/config, post-turn-analysis/config.
- **Credentials, 1:** /api/v1/api-keys.
- **UI preferences, 2:** user-settings, user-settings/:name.
- **In neither list, 6:**
  - /api/v1/ping (204 keep-alive)
  - /api/v1/invitations
  - /api/v1/budget-notices
  - /health, /health/version, /static/artisyn-hooks-installer.tgz (public, no guard)

/api/v1/vscode/* has no GET routes. Favorites have no GET of their own (only POST `R/:repoId/sessions/:sessionId/favorite`).

## 4. Flagged items

**a. Raw logs can starve the UI (most important).**
- `/logs`, `/logs/delta` and `/logs/parts/…` share one FIFO semaphore: **2 permits per worker by default**, unbounded queue, no timeout (`logs/streaming/log-stream-limiter.ts:5-16`; used at `logs/repositories.controller.ts:2048`, `2083`, `2175`).
- A slow client keeps its permit until it drains or disconnects (`logs/streaming/response-stream.ts:20-55`).
- So two slow PAT downloads block session viewing for everyone on that worker. FR-13's limit of 1000 does not help.
- Suggestion: a separate, smaller PAT share of the permits, or 429 when no permit is free.

**b. Side effects under allowed prefixes: one, harmless.** `logs/parts/:partSessionId/:logType` fills and sweeps a disk gzip cache (`logs/part-cache/part-cache.service.ts:230-271`). It never touches the DB.

**c. /auth/me.** `AutoIdentifyGuard` can call `req.logIn`, which creates a session (Mode 1, localhost only). It skips this when a Bearer header is present (`auth/guards/auto-identify.guard.ts`), so a PAT is safe.

**d. Secrets: none returned as credentials.**
- Team invitations carry ids, invitee email and status, with no token or link (`teams/teams.service.ts:874`). Only the owner and managers can read them.
- By documented contract, secret-audit responses carry a mask and a 16-hex id, never the value (`secrets/secret-audit.types.ts:2-4`).
- Raw logs, tool-call detail and the hook-state `logTail` are free text, so they can contain whatever the session contained. The owner already accepted this for raw logs.

**e. Admin-only outside /admin: none among GETs.** Under logs, secrets, teams and sessions I found no admin-role check; it appears only in the two admin guards.

**f. Export download is barely usable with a PAT.**
- It is not a one-time ticket: the file stays until the job TTL, 30 minutes by default (`logs/export-import-job-cleanup.scheduler.ts:91`).
- The job must be started by the same user through `POST R/:repoId/export` (:263), which a PAT cannot call, and no GET lists jobs.
- So AC-17 works only if the user starts the export in the UI and copies the jobId.

**g. Long-lived requests.** No SSE; live views poll. Long responses are the three log streams and the export zip. `PAT_MAX_CONCURRENT_REQUESTS` must be released on response `close`, not when the handler returns, because these write through `@Res`.

**h. Use of `req.session`.**
- `SessionAuthGuard` reads `session.passport.user`, only to log why it rejected (`auth/guards/session-auth.guard.ts:24`).
- Azure sign-in uses `oauthState` / `oauthNonce` (`auth/auth.controller.ts:213`, `auth/azure/azure-callback.controller.ts:44`).
- `session.destroy` is in logout and delete-account; `sessionID` is in change-password.
- No allowed handler reads it; they use `req.user`. `req.logIn(user, { session: false })`, as the VS Code token does, is enough.

**i. Middleware order** (`app.module.ts`, `vscode-auth/vscode-bearer.middleware.ts`)
- `VscodeBearerMiddleware` takes any Bearer value. An `lhp_` token reaching it counts as a **failed API key** in the throttle. PAT middleware must run first, and that one must skip `lhp_`.
- Bearer sign-in is skipped when a session cookie already authenticated the request. Decide what cookie + PAT means; I suggest that an `lhp_` header always applies PAT rules, otherwise writes pass on the cookie.
- In Mode 1 the `X-LogHub-Identify-As` header also signs in before the Bearer check.

**j. POST routes that are really reads.** Of 53 POSTs, a PAT user loses:
- `R/:repoId/export`: cannot start an export. Raw logs remain readable per session.
- `R/:repoId/secret-patterns/test` and `T/:teamId/secret-patterns/test`: a pure pattern check, minor.

No list, search or report uses POST.

**k. Duplicates that FR-6 would freeze.** Five report routes return the same DTO as their analytics twin: tool-analytics, token-usage, productivity-counters, active-sessions, claude-versions. `/logs` is described in code as the legacy shape that `/logs/parts` replaces.

## 5. Recommended change
1. **Add** `/api/v1/budget-notices` (`logs/budgets/budget-notices.controller.ts:64`, N) and `/api/v1/invitations` (`teams/invitations.controller.ts:25`, I). Both are pure reads of the owner's own data that the UI uses. Marking notices as read is a separate POST.
2. **Drop** `R/bootstrap-import/:jobId/status` and `R/:repoId/import/:jobId/status`. They only track imports, which a PAT cannot start.
3. **Keep** the export status and download routes, and document that the export starts in the UI. The alternative, allowing the export POST, contradicts FR-3, so that is the owner's call.
4. **Enforce by a per-handler marker** (e.g. `@PatReadable()`), default deny, not by URL prefix. A prefix would silently admit any later GET under `/repositories/*`, which the requirements forbid. The same marker can drive the OpenAPI list and a meta-test.
5. **Define behaviour for unguarded public routes** (/health*, installer, auth/config). AC-15 says a PAT is refused off the allowlist, but these answer without any credential. I suggest ignoring the PAT there.
6. **Owner may decide:** leave the five duplicate reports and legacy `/logs` out of the documented v1 surface, to avoid freezing them.

## Not verified
- Nothing was run; this is static reading only.
- I did not read every service body line by line. The "no writes" result comes from the call-graph script, which does not follow guards, interceptors or dynamically dispatched callbacks. I read the session, auto-identify, auth-mode and team-access guards by hand.
- I did not check query cost of the heavy analytics routes, or every field of each response for sensitive content.
- I did not check what the client stores in user-settings.

