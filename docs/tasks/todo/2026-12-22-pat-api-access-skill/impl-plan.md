# Implementation Plan: Personal Access Tokens and an API Access Skill

## TL;DR

- **External surface:** 9 new routes (3 user, 6 admin), 3 new tables, 1 new column, 3 env vars, a static OpenAPI file, two client URLs, additive fields in `/health/version` and `/admin/users`, and a skill, a helper and two `Read` deny rules in the hook plugin and its installer. All of it is additive; nothing existing changes.
- **Auth:** a new server module `pat`. A middleware signs one request in with a `Bearer lhp_…` token, and one global guard refuses that request on every handler not marked `@PatReadable`. Rejected: a list of URL prefixes, because a GET route added later under `/repositories/*` would become readable unnoticed.
- **No cross-worker messages:** every PAT request reads the token, its user and the settings with one indexed query, and only the slow argon2 check is cached. Revoke and switch-off then work at once in every worker and instance. Rejected: the API-key cache with IPC invalidation, which needs new message types and still lags between instances.
- **DB:** `personal_access_tokens`, `pat_usage_hourly`, `server_settings` (a general key/value store the M2M task will reuse) and `users.pat_allowed`.
- **API reference without a new dependency:** a build script reads the controllers and TypeScript types and writes `openapi.json`; the PoC resolved all routes in about 2 s. Rejected: `@nestjs/swagger`, which cannot read interfaces, so about 190 response types would have to become classes. A small page in our client shows the document; Swagger UI and Redoc were rejected as heavy bundles under our CSP.
- **Largest piece of work:** 1368 response fields and 63 routes have no description today. Chunks 6 and 7 write them, and after that the build fails on a missing one.
- **Raw logs:** PAT requests may hold all but one of the log-stream permits (2 per worker by default, shared with the UI). Without this, two slow scripts would block session viewing for everyone; the limit of 1000 requests does not prevent it.
- **Skill:** the plugin gets its first skill, `loghub-api`. It connects with a PAT and then answers free-form questions about the user's data with scripts the agent writes from the API reference. A small helper script does the deterministic parts (server address, availability, gitignored file). Rejected: instructions only, because the agent is denied reading the config that holds the server address.

## Reference

[requirements.md](requirements.md) · [GET route audit](research/get-routes-audit.md) · [OpenAPI PoC](../../../pocs/2026-12-23-1341-openapi-from-ts-types/README.md)

## Architecture decisions

**Token and request handling**

- The value is `lhp_` + the format-2 API-key body (`<slug6>-<26>-<26>`), reusing `api-key.util.ts`; hashing and comparison are the same as for API keys.
- `PatMiddleware` runs after session/passport and before `VscodeBearerMiddleware`, on the same routes. It acts on every Bearer value starting with `lhp_`; the VS Code middleware skips such values.
- When a request carries both a session cookie and a PAT, the PAT wins: `req.user` becomes its owner for that request, without a session. Otherwise a write would pass on the cookie.
- The middleware answers a bad PAT itself, on every route it covers, public ones included. Failed attempts use their own instance of the API-key throttle, so bad PATs never block hook keys from the same address; an address over the limit gets 429 only for unknown tokens.
- The guard refuses in this order: method other than GET/HEAD → 403 `pat_read_only`; handler without the marker → 403 `pat_route_not_allowed`.
- On hook routes nothing changes: they read only `X-API-Key`, and an `lhp_` value there is an invalid key (401).
- The concurrency slot is taken after the token is verified and released on response `finish` or `close`, as `RequestMetricsMiddleware` does, because log and export bodies outlive the handler.
- PAT log streams wait in the existing `LogStreamLimiter` queue; a PAT may hold at most `max(1, permits − 1)` permits, and a waiting PAT never holds back a UI request.

**Lifetime and state**

- Effective expiry = the earlier of `expires_at` and `created_at` + current maximum. It is computed, never written back, so raising the maximum again restores a token.
- Current maximum = the smaller of the admin setting and `PAT_MAX_LIFETIME_DAYS`, ignoring whichever is unset.
- Retention deletes a revoked token by `revoked_at` and an expired one by `expired_seen_at`, which the job stamps the first time it sees the token expired and clears if it is valid again. Without it, lowering the maximum by mistake would delete old tokens within one tick.
- The three retention steps (stamp, delete tokens, delete usage buckets) run in the existing `SessionRetentionService` tick, each in its own `try`, independent of the session purge.

**Usage and logging**

- Usage counts and `last_used_at` are collected in memory and flushed every minute and on shutdown with an additive upsert, following the existing scheduler + `onModuleDestroy` pattern.
- The PAT log line is written on response end by the same code that counts usage; the path is logged without its query string, through `safeLogText`.

**API reference**

- The generator (`scripts/openapi/`) follows `build:help`: a build step with gitignored output in `client/public/`, wired into the same places (build, client predev/prebuild, scenario stands). The server serves the file as static content, so there is no new route.
- A route is in the document exactly when its handler has `@PatReadable`, so the document and the access rule cannot differ.
- Descriptions are written only in the code, as JSDoc on handlers and response types; the generated document is never edited. Their quality rule is `.claude/rules/server.md`, "API descriptions (OpenAPI)". The 45 distinct parameter names repeat across 335 parameters, so their common description is a shared constant in the server code, and a handler overrides it with JSDoc where the meaning differs. What types cannot express (9 routes with a free-form query, 2 streamed bodies) and the examples are given in the marker.
- The compatibility rule (FR-6) lives in a new KB article `public-api.md`, and a short version is in the document's `info.description`.

**Hook plugin**

- The helper is a new bundle entry `pat-connect.js`; it takes the server address from `env-context.js` and never prints the token.
- The token file is `.artisyn/config/log-hub-pat.local` in a repository and `~/.artisyn/log-hub-pat.local` outside one. Both files join the existing `Read` deny rules, and the installer's uninstall matcher is extended with them. Uninstalling the hook deletes the repository file with the rest of `.artisyn/config/`; it keeps the home file, which other repositories may use, and prints a line that names it and suggests revoking the token.
- Outside a repository there is no hook config, so the skill asks the user for the server address and passes it to the helper. The deny rules do not apply there either: only the skill text and the helper, which never prints the token, protect it.
- The skill gives a method, not a list of questions: find the routes in the OpenAPI document, script the fetching and counting, answer from the output. It tells the agent to search the document (about 300 KB) instead of reading it whole.
- Access scripts are always Node.js with built-in modules only, because the hook already requires Node. They are kept next to the token file's folder, in `.artisyn/loghub-api/` (`~/.artisyn/loghub-api/` outside a repository), reused for later questions, and ignored by a `.gitignore` of its own (`*`), as the installer does for `.artisyn/ai_work_dir/`.
- The skill names the traps that make a number wrong: paging, one session linked to several repositories, sub-agent sessions, other people's sessions in shared repositories, time zone, and data already removed by retention (`GET /api/v1/sessions/retention-days`).

**Contracts between chunks**

- `@PatReadable({ summary, tag, operationId?, query?, response?, example? })` — handler decorator from the `pat` module; `query` and `response` are only for what types cannot express.
- `req.pat: { tokenId: number; userId: number } | undefined` — set by the middleware for a verified PAT.
- `ServerSettingsService.get<T>(key, fallback)` / `set(key, value, userId)` — over `server_settings`, read from the DB every time.
- `PatPolicyService.current(): { enabled, forcedOff, maxLifetimeDays, envMaxLifetimeDays }` — settings combined with the environment.
- `PatUsageService.record(tokenId, userId, refused)` and `LogStreamLimiter.acquire(signal, { pat: boolean })`.
- Settings row: key `pat`, value `{ enabled: boolean, maxLifetimeDays: number | null }`; a missing row means `{ false, 365 }`.
- Client routes: `#/api-reference` (public) and `#/api-keys?tab=access-tokens`.

## External surface

### API

All routes are new and accept a cookie session only; a PAT is refused. Errors keep the project's body with a stable code in `error`. Dates are ISO strings.

`Token` = `{ id, name, slug, createdAt, expiresAt: string | null, lastUsedAt: string | null, revokedAt: string | null, status: 'active' | 'expired' | 'revoked' }`, where `expiresAt` is the effective expiry. No response contains a hash.

| Route | Access | Request | Response |
|---|---|---|---|
| `GET /api/v1/personal-access-tokens` | user | | `{ availability: { state: 'available' \| 'disabled_by_env' \| 'disabled' \| 'user_not_allowed', maxLifetimeDays: number \| null }, tokens: Token[] }` |
| `POST /api/v1/personal-access-tokens` | user | `{ name, expiresAt: string \| null }` | 201 `Token & { token }`, the only time the value is returned. 403 `pat_disabled` / `pat_user_not_allowed`; 400 `pat_lifetime_exceeded`, also for `null` while a maximum is set; 409 `pat_name_taken` |
| `DELETE /api/v1/personal-access-tokens/:id` | owner | | 204; repeating it is also 204; 404 for another user's token |
| `GET /api/v1/admin/pat/settings` | admin | | `{ enabled, forcedOffByEnv, maxLifetimeDays: number \| null, envMaxLifetimeDays: number \| null }` |
| `PUT /api/v1/admin/pat/settings` | admin | `{ enabled, maxLifetimeDays: number \| null }` | as GET. 409 `pat_forced_off` when turning on against the env; 400 `pat_max_lifetime_above_env` |
| `GET /api/v1/admin/pat/tokens` | admin | `userId?`, `status?`, `limit?`, `cursor?` | `{ tokens: (Token & { userId, userEmail, userAllowed })[], nextCursor: string \| null }` |
| `DELETE /api/v1/admin/pat/tokens/:id` | admin | | 204; repeating it is also 204 |
| `PUT /api/v1/admin/users/:id/pat-allowed` | admin | `{ allowed: boolean }` | `{ userId, allowed }` |
| `GET /api/v1/admin/pat/usage` | admin | `from`, `to`, `userId?`, `tokenId?` | `{ from, to, buckets: { hour, requests, refused }[], totals: { requests, refused } }`; `from` is limited to the retention period |

Changes to existing routes, all additive:

- **PAT access:** the 84 GET routes listed in FR-3 accept `Authorization: Bearer lhp_…`. HEAD follows GET.
- **Refusals of a PAT:**
  - 401 `pat_invalid` (unknown), `pat_expired`, `pat_revoked`, `pat_disabled`, `pat_user_not_allowed`; the last four are sent only after the secret has matched. A PAT of a disabled account gets `pat_invalid`.
  - 403 `pat_read_only`, `pat_route_not_allowed`.
  - 429 with `Retry-After`: `pat_throttled` (failed attempts) or `pat_too_many_requests` (concurrency).
- **`GET /health/version`:** the capability `pat-1` and a field `pat: { enabled: boolean }`, cached for at most 10 s. `vscodeApi` does not change.
- **`GET /api/v1/admin/users`:** a field `patAllowed: boolean`.

Compatibility: older clients ignore the new fields. Cookie sessions, API keys and VS Code tokens keep their behaviour, because neither of those formats starts with `lhp_`.

### DB

One additive migration. No backfill is needed: the defaults mean "off".

- **`personal_access_tokens`:** `id` serial PK; `user_id` int not null, FK `users` on delete cascade; `name` varchar(255) not null; `slug` varchar(6) not null, unique; `part_a_hash`, `part_b_hash`, `part_b_salt` text not null; `created_at` timestamptz not null default now; `expires_at`, `last_used_at`, `revoked_at`, `expired_seen_at` timestamptz null. Unique `(user_id, name)` where `revoked_at` is null, which also serves lookups by user.
- **`pat_usage_hourly`:** `hour` timestamptz not null; `token_id` int not null, FK `personal_access_tokens` on delete cascade; `user_id` int not null, FK `users` on delete cascade; `request_count`, `refused_count` int not null default 0. PK `(hour, token_id)`; indexes `(token_id, hour)` and `(user_id, hour)`.
- **`server_settings`:** `key` text PK; `value` jsonb not null; `updated_at` timestamptz not null default now; `updated_by_user_id` int null, FK `users` on delete set null.
- **`users.pat_allowed`:** boolean not null default false.

Rollback: an older server ignores all of it, and the data stays for the next upgrade.

### Other

- **Env vars**, all optional:
  - `PAT_ENABLED`: only `false` has an effect and forces PATs off.
  - `PAT_MAX_LIFETIME_DAYS`: positive integer, unset by default. An invalid value stops the server at startup, because ignoring it would silently lift a security limit.
  - `PAT_MAX_CONCURRENT_REQUESTS`: per worker, default 1000, through `LIMITS` in `secure-config.ts`.
- **Token format:** `lhp_<slug6>-<26>-<26>`.
- **OpenAPI document:** `GET /openapi/v1.json`, static, public, OpenAPI 3.1, `info.version` `1.0`. From this release a documented route or field is not removed or changed incompatibly within v1; additions raise the minor number.
- **Client URLs**, linked from installed hooks that may be old, so they are never renamed or removed:
  - `#/api-reference`: public.
  - `#/api-keys?tab=access-tokens`: needs a sign-in; an older client ignores the parameter and opens the first tab.
- **Server log:** one line per PAT request with time, token id, user id, method, path, status.
- **Hook plugin** (minor version bump): `skills/loghub-api/SKILL.md` and `scripts/pat-connect.js`. Commands, each printing one JSON object:
  - `status` → `{ serverUrl, state: 'ok' | 'server_too_old' | 'pat_off' | 'unreachable' | 'not_configured', apiReferenceUrl, openapiUrl, tokenPageUrl }`
  - `prepare` → `{ file, created, ignored, scriptsDir }`; it creates the empty token file and the ignored scripts folder, and refuses when git tracks the file.
  - `check` → `{ state: 'ok' | 'empty' | <401 code> | 'unreachable' }`
  - Every command accepts `--server-url <url>`, which wins over the hook config and is required outside a repository (`not_configured` without it).
  - Older hooks work as before, and a new hook on an older server reports `server_too_old`.
- **Files on the user's machine:**
  - Token file, plain text holding only the token: `<repo>/.artisyn/config/log-hub-pat.local`, or `~/.artisyn/log-hub-pat.local` outside a repository.
  - Scripts folder: `<repo>/.artisyn/loghub-api/`, or `~/.artisyn/loghub-api/`. Uninstall keeps it, because it holds the user's scripts and no token.
- **`Read` deny rules** in `.claude/settings.local.json`: `Read(~/.artisyn/log-hub-pat.local)` and `Read(//<absolute repo path>/.artisyn/config/log-hub-pat.local)`. The installer's uninstall removes both shapes; an uninstall by an older installer leaves them behind, which is harmless.
- **Installer:** an update also removes files under the plugin's `skills/` that are no longer shipped.

## Test coverage plan

- **API contract:** rows for the 9 new routes; changed rows for `/health/version` and `/api/v1/admin/users`; PAT-actor rows for an allowed, a write, an unmarked and an admin route. The existing router meta-test also checks that the live `@PatReadable` routes equal the OpenAPI paths (AC-5, AC-15).
- **Scenarios, steps in existing files:** `s-key-01` (user life of a PAT, refusals, expiry, throttle, raw logs, export download, secret report), `s-adm-01` (settings, list, usage), `s-adm-02` (per-user switch), `s-slife-08` (retention), `s-auth-09` (account deletion), `s-vsc-01` (VS Code token unchanged), `s-plat-01` (health fields, API reference page), `s-inst-01` / `s-inst-02` / `s-inst-04` (skill files, helper commands; uninstall removes both deny rules and keeps the home token file and the scripts folder), and the tour screen registry.
- **Algorithm:** rows in `secure-config-gate.json` for the new limit, and in the rows file of `hook-user-state-bootstrap.md` for the two new deny rules.
- **Not automated:** how an agent follows the skill (AC-7, AC-21, AC-22). The helper is covered by scenarios; a manual `claude -p` run with questions the skill does not mention checks the rest.

### Manual agent run, 2026-12-23

`claude -p` (model alias `sonnet`) on a mode-A scenario stand with synthetic sessions in two repositories and a retention of 30 days. The plugin came from the stand's installer archive, loaded with `--plugin-dir` and without its `hooks/` folder, so only the skill was under test. The driver was a temporary spec, deleted after the run.

| Prompt | Result |
|---|---|
| "connect to Log Hub" (AC-7) | Gave the token page and API reference links of the stand, created the ignored token file and asked not to paste the token into the chat. After the file was filled and the session resumed, `check` answered `ok`. |
| Sessions in December 2026, all repositories (AC-21) | 7. The UI (Executive Summary, same period) shows 4 and 3. |
| Tokens in December 2026 in one repository (AC-21) | Input 5,400, output 1,100, cache read 12,000. The UI (Analytics, tokens) shows 5.4K, 1.1K and 12.0K. |
| Sessions in November 2026, only its last week still inside the retention (AC-22) | "2, but the server has probably deleted most November sessions", with the 30-day limit and the date before which data is gone. |

The answers came from Node.js scripts without installed packages. The token's secret parts were in none of the session streams. The UI numbers were read in a second pass on a new stand with the same seeded sessions. Not tried: a period that lies wholly before the retention.

## Visual/UX notes

- Follow the six wireframes; reuse the API Keys page's form, table and reveal banner, and the admin table, switch and confirmation dialog. The usage chart uses Recharts through `ChartResponsiveContainer`.
- The API Keys page has to read its tab from `?tab=`, as the admin page does, so that the skill can link to it.
- API reference page: routes grouped by tag; each route expands to its description, parameters, response fields as a tree, an example and a `curl` line. A search field filters routes; a link downloads the JSON. It is text only and never calls the API.
- New pages join existing lazy groups.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Schema, settings store and policy | 4 | first; everything builds on it |
| 2 | PAT authentication and access rule | 6 | needs 1 |
| 3 | Usage, request log and retention | 4 | needs 2 |
| 4 | User and admin API | 5 | needs 1–3 |
| 5 | OpenAPI generator | 5 | needs the marker from 2 |
| 6 | API descriptions: OTEL, budgets, secrets, tool monitoring | 4 | needs 5 |
| 7 | API descriptions: the rest, and the strict check | 5 | needs 6 |
| 8 | Client: user token page and API reference | 5 | needs 4, 5 |
| 9 | Client: admin pages | 4 | needs 4 |
| 10 | Hook plugin: helper and packaging | 4 | needs 4, 5 |
| 11 | Hook plugin: the skill | 6 | needs 7, 10 |
| 12 | Documentation | 4 | needs 1–11 |
| 13 | Tests | 5 | last |

### Chunk 1 — Schema, settings store and policy
The tables exist, and the server knows whether PATs are on and how long they may live.
Where: `server/src/database`, `server/drizzle/migrations`, new `server/src/pat` and `server/src/server-settings`, `server/src/common`
- [ ] The tables and the column match External surface, with comments and a regenerated DB state; the migration runs on a clean and on an existing DB
- [ ] `ServerSettingsService` and `PatPolicyService` have the signatures in Architecture decisions, and without a settings row PATs are off with a 365-day maximum
- [ ] The three env vars behave as in External surface, including the startup stop on an invalid `PAT_MAX_LIFETIME_DAYS`
- [ ] The env vars are in `server/.env.example` and `release-template/.env.example`

### Chunk 2 — PAT authentication and access rule
A valid PAT reads exactly the allowed routes as its owner, and nothing else.
Where: `server/src/pat`, middleware wiring in `app.module.ts`, `server/src/vscode-auth`, markers on the allowed handlers, the log-stream limiter
- [ ] The 84 routes of FR-3 have `@PatReadable`, and a PAT returns the same data there as the owner's cookie session
- [ ] Any other route or method refuses a PAT with the codes in External surface, also when a valid session cookie is sent with it
- [ ] An expired, revoked, switched-off or not-allowed PAT, and one of a disabled account, is refused from the next request on, in every worker
- [ ] Repeated bad PATs get 429 with `Retry-After` while valid PATs and hook keys from the same address keep working; VS Code tokens behave as before
- [ ] Requests above the concurrency limit get 429, and the slot is freed when the response ends or the client disconnects
- [ ] PAT log streams cannot take the last permit when there is more than one

### Chunk 3 — Usage, request log and retention
Every PAT request is counted and logged, and old data goes away.
Where: `server/src/pat`, `server/src/sessions` (retention service)
- [ ] Within a minute, the hourly buckets and `last_used_at` reflect all requests, refused ones included; several workers writing one bucket add up; shutdown flushes the rest
- [ ] Each PAT request leaves one log line with the fields in External surface and no token value
- [ ] The retention tick deletes old buckets and long-dead tokens as in Architecture decisions, logs the counts, and does so even when the session purge fails or finds nothing
- [ ] A token that just became expired because the maximum was lowered is kept for the full retention period

### Chunk 4 — User and admin API
Users manage their tokens; admins control and watch them.
Where: `server/src/pat` (controllers), `server/src/admin` (users), `server/src/health`
- [ ] The 3 user routes work as in External surface, and the token value appears only in the create response
- [ ] The 6 admin routes work as in External surface and refuse non-admins
- [ ] The name of a revoked token can be reused; an active one gives 409
- [ ] `/health/version` and the admin user list have the new fields
- [ ] Deleting an account removes its PATs and their usage

### Chunk 5 — OpenAPI generator
The build produces the API document from the code.
Where: new `scripts/openapi/`, build and stand scripts, `@PatReadable` arguments
- [ ] The build, the dev client and the scenario stands produce `openapi/v1.json`; the server serves it without a login, and the file is gitignored
- [ ] The document is valid OpenAPI 3.1, holds exactly the marked routes, has unique operation ids, and describes authentication, the refusal codes and the compatibility rule
- [ ] The 9 free-form query routes and 2 streamed responses are fully described
- [ ] All 45 parameter names have a description
- [ ] The generator lists every route and field without a description; it only warns at this point

### Chunk 6 — API descriptions: OTEL, budgets, secrets, tool monitoring
These areas read as a finished reference.
Where: JSDoc on types and handlers in `server/src/logs/otel`, `logs/budgets`, `server/src/secrets`, `logs/tool-monitoring`
- [ ] Every route and response field of these areas has a description that follows the rule in `.claude/rules/server.md`
- [ ] A fresh subagent has compared every description with the code, and those it found false, empty or vague are fixed
- [ ] Every route of these areas has an example with invented data
- [ ] Only comments and marker arguments changed; no type or behaviour did

### Chunk 7 — API descriptions: the rest, and the strict check
The reference is complete and stays so.
Where: JSDoc in the remaining `server/src/logs` areas, `server/src/teams`, `auth`, `ai-tool-versions`, `sessions`, `database/schema`; the generator
- [ ] Every remaining route and response field has a description that follows the same rule
- [ ] A fresh subagent has compared every description with the code, and those it found false, empty or vague are fixed
- [ ] Every remaining route has an example with invented data
- [ ] A missing description or example now fails the build and names the route or field
- [ ] Only comments and marker arguments changed in the server code

### Chunk 8 — Client: user token page and API reference
A user creates, sees and revokes tokens, and reads the API reference.
Where: `client/src/viewer/pages/api-keys`, a new API reference page, routing, `api.ts`, the help link handling
- [ ] The Access Tokens tab matches the wireframes, including both disabled states and the one-time reveal
- [ ] `#/api-keys?tab=access-tokens` opens the tab, also after a sign-in
- [ ] The expiry choices respect the maximum, and "no expiry" is offered only without one
- [ ] `#/api-reference` works signed out and offline, and shows everything listed in Visual/UX notes
- [ ] The token tab and in-app help articles can link to the API reference

### Chunk 9 — Client: admin pages
The admin turns PATs on, allows users, revokes tokens and sees usage.
Where: `client/src/viewer/pages/admin`, `tab-ids.ts`, `api.ts`
- [ ] The settings block matches the wireframes, including the state locked by the environment and the env upper bound
- [ ] The token list filters by user and status, marks tokens of not-allowed users and revokes after confirmation
- [ ] The Users tab has the "PATs allowed" switch
- [ ] The usage view shows the hourly chart and both totals for all tokens, one user or one token

### Chunk 10 — Hook plugin: helper and packaging
The plugin can carry a skill, and the deterministic connection steps work without showing the token.
Where: `hook/`, `artisyn-hooks-installer/`, `scripts/build-hooks-installer.js`, `scripts/refresh-dogfooded-hook.js`
- [ ] The plugin ships the helper and everything under `skills/`, and an update removes skill files that are no longer shipped
- [ ] `status`, `prepare` and `check` behave as in External surface, inside a git repository and, with `--server-url`, outside one, and never print the token
- [ ] The token file is gitignored before it exists, readable only by its owner where the OS supports it, and, in projects with the hook, covered by the `Read` deny rules; the scripts folder is ignored too
- [ ] Uninstall removes both new deny rules and the repository token file, and names the home token file it keeps

### Chunk 11 — Hook plugin: the skill
An agent connects to Log Hub and answers the user's questions about their data.
Where: the `loghub-api` skill in `hook/`
- [ ] The skill's `description` starts with the trigger sentence of FR-14, word for word, and also names connecting to Log Hub
- [ ] It covers the whole flow of FR-7: availability and what to ask the admin for, the links, pasting the token into the file, and what to do when a token is pasted into the chat
- [ ] It covers FR-14 as a method without a list of questions, with the Node.js rule, script location and traps from Architecture decisions
- [ ] It requires every answer to state its scope and any gap in the data
- [ ] It names no internet address as a source
- [ ] The hook version is bumped, `INSTALL_HOOK.md` is updated, and the installer and the dogfooded copy are rebuilt with the skill

### Chunk 12 — Documentation
Users, admins and developers find how it works.
Where: `user-docs/`, `docs/knowledgebase/`
- [ ] User docs explain creating and using a token, and admin docs the switches, env vars, usage and retention; both are in the in-app help
- [ ] New KB article `public-api.md` holds the access rule, how to add a route, the generator and the compatibility rule
- [ ] The KB articles on authorization, endpoints, retention, DB, the hook and twins match the change, and the KB index is updated
- [ ] `CLAUDE.md` lists the new build step in its command table, and `.claude/rules/server.md` names the generator command

### Chunk 13 — Tests
Each acceptance criterion has a check the test policy allows.
Where: `server/test/contract`, `tests/scenarios`, `docs/algorithm-examples`
- [ ] The contract rows and the "marked routes = OpenAPI paths" check from the Test coverage plan exist and pass
- [ ] The scenario steps from the Test coverage plan exist and pass, without a new scenario file
- [ ] The two algorithm rows files have the new rows
- [ ] AC-1 to AC-20 are each covered by a named row or step, except the agent's behaviour in AC-7; AC-21 and AC-22 are checked by the manual run
- [ ] The tour screen registry knows the new tabs and the API reference page
