# Implementation Plan: M2M Token for Running Log Hub Inside a Larger Platform

## TL;DR

- **External surface:** 58 new M2M routes under `/api/m2m/v1`, 3 new admin routes, 1 new table, 1 new column, a `server_settings` table shared with GH-268, 2 env vars, a token format, an `m2m/` folder in the release zip, and a hook installer that asks nothing without a terminal. All of it is additive.
- **One change applies without the env var too:** in `password-confirm`, setting a password through any emailed link now confirms the email. FR-6 asks for it, so it is a deliberate exception to "an upgraded server without the variable behaves exactly as before".
- **Auth:** a new server module `m2m`. A middleware checks the token before the body is parsed, as the API-key precheck does. M2M routes run without session, passport or `req.user`, and no other route reads the M2M header.
- **New mechanism: one ambient DB transaction.** The injected Drizzle handle resolves to the current transaction, so existing services and the log record commit together ([PoC](../../../pocs/2026-12-23-1349-ambient-db-transaction/README.md)). Only M2M calls open one. Rejected: a `tx` parameter through about 40 methods of 10 services, where one forgotten read or write would silently leave the transaction.
- **Existing services are reused.** M2M controllers call the same services as the UI, acting as the team or repository owner; a change without a human author is stored with an empty author. Rejected: a separate M2M service layer, because its rules would drift from the UI's.
- **DB:** new `m2m_log`; `password_reset_tokens.emailed`, because only an emailed link may confirm a mailbox; `server_settings` for the switch.
- **Refused calls** are counted in memory and written to the log every 2 seconds, with a cap on sources. Rejected: one DB write per anonymous call.
- **Generator:** one bundled file with a pure-JavaScript argon2 (`@noble/hashes`), so an offline operator needs no `npm install` ([PoC](../../../pocs/2026-12-23-1350-m2m-token-bundle/README.md)). The dependency is only in `m2m/`. Rejected: the native `argon2` package.
- **Beyond the contract table:** 4 routes for budgets of one team repository. The UI has them and FR-9 says "every setting", but the table in the requirements misses them.

## Reference

[requirements.md](requirements.md)

## Architecture decisions

**Token and request handling**

- The checks are those of API-key format 2: SHA3-256 of part B in constant time, then argon2id of part A with the API-key parameters. One check takes 0.1 ms, so nothing is cached.
- Order of answers: 404 not configured, then 401 or 429, then 403 `m2m_disabled`. The switch is read from the DB on every call.
- Failed tokens use their own instance of the API-key throttle with the same limit (`API_KEY_FAIL_LIMIT`), so they never block hook keys from the same address.
- A malformed `M2M_TOKEN_HASHES` stops the server in the same place as the auth configuration check. Two values with one token id are malformed too.
- The generator only writes the format and the server only reads it, so it is not a shared package. The scenario runs the real generator against a real server, and the pair is listed in the twins article.

**Transaction and side effects**

- Work that must not run before the commit goes through `afterCommit`: the secret-scan and team-recompute kicks, API-key cache invalidation, session deletion and security log lines. Outside a transaction it runs at once, as today.
- Inside a transaction `afterCommit` only registers the work and resolves at once; `runInTransaction` awaits all of it after the commit, before it returns.
- The set-password email of `POST /users` is not deferred work: the link is issued in the transaction, and the controller sends the email after `run` has returned and puts the outcome into `emailDelivery`.
- After a caught unique violation PostgreSQL refuses further queries in the transaction. The `existing` object of a 409 is therefore read before the insert or, when two calls race, after the rollback.
- A failing after-commit step is logged and does not fail the call, because the change is already stored.
- Saving team-repository settings through M2M queues the statistics recompute in the existing `team_repo_recompute_queue`. For a user's repository there is no queue: the recompute runs after the commit and before the answer, as in the UI.
- Unique violations are recognised by one shared helper that also looks at `err.cause`. The checks in `admin.service.ts` and `users.service.ts` miss Drizzle's wrapped errors today.

**Rules that differ from the UI**

- An empty caller means the installation token: the "not yourself" checks do not apply, all others do. `disabled_by` and `created_by` stay empty. Budget events store the actor email as `M2M <token id>`.
- "Last active admin" becomes one locked check, shared by disabling and the M2M role change. The UI role route keeps its answers.
- Adding a member and changing the access mode both lock the team row, so a team cannot become `transparent` while a member is being added.
- Adding a member directly marks that person's pending invitation to the team as accepted; otherwise accepting it later would fail.
- Rotating an API key replaces the row, so the key gets a new id. An updated hash in the same row would leave the old value working in caches, which re-check only the row id.
- Emails requested through M2M have no hourly limit: the 100 per hour of `strict-managed` protects against misuse of an admin session and would stop a platform that adds many users at once. The platform asks for each email explicitly, and the log shows the calls.
- An issue request may contain `kind`, and only `hook` is accepted. The global validation drops unknown fields silently, so without this a request for a `vscode` key would return a hook key.
- `repoUrl` must be an `http(s)`, `ssh` or `git@host:path` address; the stored form is the one ingest uses. Local paths and local identities answer 400.
- Team-repository settings are found by team and URL, because M2M may configure a link before anyone has a repository row for it.
- An imported placeholder account counts as existing: creating it answers 409, and its attributes include `imported: true`.

**Log**

- A handler returns its result, a target text and whether anything changed. The write wrapper runs it in the transaction and adds the record only when something changed, so an equal update leaves the data, `updated_at` and the log as they were.
- A failure of any call with a valid token is recorded in one place, before the answer is sent. This includes body-parser and validation errors and unknown routes.
- Refused calls: at most 100 addresses per reason, window and worker; the rest are counted in one row with the address `other`. IPv6 addresses are grouped by /64, as in the throttle.
- Old records are deleted in the existing `SessionRetentionService` tick, in its own `try`.

**Shared with GH-268 (PAT)**

- Both tasks need `server_settings` and `ServerSettingsService`. The definition below is the one in the PAT plan. Whichever task is merged first creates them; the other one reuses them and takes the next free migration number.

**Contracts between chunks**

- `runInTransaction<T>(fn: () => Promise<T>): Promise<T>` and `afterCommit(fn: () => void | Promise<void>): Promise<void>` — from the database module.
- `ServerSettingsService.get<T>(key, fallback)` / `set(key, value, userId)`; key `m2m`, value `{ enabled: boolean }`, a missing row means on.
- `req.m2m: { tokenId: string; ip: string }` — set by the middleware for a verified token.
- `@M2mAction(id)` on every handler; `M2M_ACTIONS: { id, group, label }[]` is the single list behind the decorator, the log and the admin page.
- `M2mWriteService.run<T>(req, actionId, fn: () => Promise<{ result: T; target: string; changed: boolean }>): Promise<T>` — transaction and success record.
- `M2mLogService.recordFailure(...)`, `recordRefused(reason, ip, tokenId?)`, `recordSwitch(userId, ip, enabled)`, `list(before?, limit)`.
- `m2mConflict(code, message, existing?)` — a 409 whose body carries `existing`.

## External surface

### M2M API

Base path `/api/m2m/v1`, header `X-LogHub-M2M-Token`. The routes, methods and request fields are those of the two tables in requirements.md, "M2M API contract"; this section adds what they leave open.

**Added to the tables:** `GET`, `POST /teams/:teamId/repositories/:id/budgets` and `PUT`, `DELETE /teams/:teamId/repositories/:id/budgets/:budgetId`, with the same bodies as team budgets.

**Request details**

- Member flags are `canInvite`, `isManager` and `isAdlcTrainer`.
- `limit` is 50 by default and at most 200; `cursor` is the opaque `nextCursor` of the previous page. An invalid value answers 400.
- `ownerEmail` and the member `email` must belong to an existing user, otherwise 404 `user_not_found`.
- `POST …/api-keys` also accepts `kind`, only with the value `hook`.

**Responses.** Lists return `{ items, nextCursor: string | null }`. Creates answer 201, deletes, disable and enable 204, everything else 200. Dates are ISO strings.

| Object | Fields |
|---|---|
| Status | `version`, `authMode`, `apiVersion: 1`, `tokenId` |
| Team | `id`, `name`, `ownerId`, `ownerEmail`, `accessMode`, `createdAt` |
| Member | `userId`, `email`, `isOwner`, `canInvite`, `isManager`, `isAdlcTrainer`, `disclosureAcknowledgedAt`, `joinedAt` |
| TeamRepository | `id`, `teamId`, `repoUrl`, `addedAt`, `recomputePending` |
| User | `id`, `email`, `role`, `displayName`, `createdAt`, `disabledAt`, `passwordSet`, `imported`; `POST /users` adds `emailDelivery` |
| ApiKey | `id`, `name`, `slug`, `createdAt`, `expiresAt`; create and rotate add `key` |
| UserRepository | `id`, `repoUrl` |

- `emailDelivery` is `sent`, `failed`, `not_available` (the server has no mail in this mode) or `null` (not requested).
- Linking an already linked repository answers 200 with the existing link.

**Settings bodies** are those of the matching UI routes, with these differences:

| Setting | Difference from the UI response |
|---|---|
| Repository settings | Team level: `userConfig` is `null` and `canEditTeamConfig` is `true`. `PUT` takes `{ config }`; `null` resets it |
| Tool-monitor config | Without `wrapStatus` and, per tool, without `lastWrapperAt` and `hint` |
| Budgets | None: the UI body has no spend |
| Secret patterns | Team level without `rescan` |
| Secret files, public toggle | Without `fromSessionId`, `fromSession` and `hookVersion` |

**Errors:** `{ statusCode, error, message }`, plus `existing` where noted and `field`/`code` where the UI route has them.

| Status | `error` |
|---|---|
| 400 | `validation_failed`, `repo_url_not_remote`, `expiry_in_past` |
| 401 | `m2m_token_invalid` (missing or wrong) |
| 403 | `m2m_disabled`, `email_domain_not_allowed` |
| 404 | `m2m_not_configured`, `team_not_found`, `user_not_found`, `member_not_found`, `repository_not_found`, `api_key_not_found`, `budget_not_found`, `pattern_not_found`, `route_not_found` |
| 409 with `existing` | `team_exists`, `user_exists`, `member_exists`, `api_key_exists`, `budget_exists`, `pattern_exists` |
| 409 | `api_key_name_reserved` (the name belongs to a `vscode` key), `no_admin_yet`, `last_active_admin`, `team_has_members`, `access_mode_mismatch`, `owner_cannot_be_removed`, `new_owner_not_member`, `email_managed_by_idp`, `email_in_use` |
| 429 with `Retry-After` | `m2m_throttled` |

Compatibility: new routes only. Within v1, routes, fields and error codes are not removed or changed; additions are allowed. The M2M document says so.

### Admin API

Cookie session with the admin role; the M2M token is not accepted.

| Route | Request | Response |
|---|---|---|
| `GET /api/v1/admin/m2m` | | `{ configured, enabled, tokenIds: string[], actions: { id, group, label }[] }`; without a token `configured: false` and empty lists |
| `PUT /api/v1/admin/m2m/enabled` | `{ enabled: boolean }` | as GET; 404 `m2m_not_configured` |
| `GET /api/v1/admin/m2m/log` | `before?`, `limit?` | `{ items, nextBefore: number \| null }`, newest first; item: `id`, `kind`, `at`, `lastAt`, `ip`, `tokenId`, `action`, `target`, `status`, `errorCode`, `reason`, `count`, `actorEmail` |

### Changes to existing routes

- The shared error body may contain `existing`; only M2M sends it.
- In `password-confirm`, setting a password through an emailed link also confirms the email, whether or not M2M is configured. A link handed over by an admin or a platform does not. No request or response changes; a person who had to confirm separately no longer has to.
- `actorEmail` in the budget event lists (`GET …/budgets/events`) can be `M2M <token id>` instead of an email. The field is already free text for clients: the current client prints it as it is, so older clients show it correctly.

### DB

One additive migration, no backfill.

- **`m2m_log`:**
  - `id` bigserial PK; `kind` text not null, CHECK `call` / `refused` / `switch`; `created_at` and `last_at` timestamptz not null default now; `ip` text not null.
  - Null allowed: `token_id`, `action`, `target`, `error_code`, `actor_email` text; `status` int; `actor_user_id` int, FK `users` on delete set null.
  - For `refused` only: `reason` text (`wrong_token`, `missing_token`, `throttled`, `m2m_disabled`) and `window_start` timestamptz.
  - `count` int not null default 1.
  - Unique `(ip, reason, window_start)` where `kind = 'refused'`; index on `created_at` for the retention. For `m2m_disabled`, `token_id` is that of the latest call.
- **`password_reset_tokens.emailed`:** boolean not null default false. Links sent before the upgrade do not confirm the email, as today.
- **`server_settings`** (shared with GH-268): `key` text PK; `value` jsonb not null; `updated_at` timestamptz not null default now; `updated_by_user_id` int null, FK `users` on delete set null.

An older server ignores all three, so a rollback needs no DB step.

### Other

- **Env vars**, both optional:
  - `M2M_TOKEN_HASHES`: comma-separated hash values. Unset or empty means off; a malformed value stops the start.
  - `M2M_LOG_RETENTION_DAYS`: default 365.
- **Token:** `lhm_<id: 8 hex>-<part A: 26>-<part B: 26>`; parts are `[a-z0-9]`.
- **Hash value:** `v1.<id>.<salt: 32 hex>.<sha3-256: 64 hex>.<base64url of the argon2id PHC string>`, 236 characters of `[A-Za-z0-9._-]`.
- **Generator:** `node generate-token.js` prints the token once and the line `M2M_TOKEN_HASHES=…`; `--json` prints `{ token, id, hash }`. It writes no file.
- **Release kit:** the zip gets `m2m/README.md` and `m2m/generate-token.js`. Loose assets stay the same.
- **Hook installer:** without a terminal, a missing `.claude/` folder is created without a question. With a terminal nothing changes. The hook version is raised with this change. The documented command is `npx --yes "<server>/static/artisyn-hooks-installer.tgz?v=<hook version>" install --server-url <server> --api-key <key> --otel-existing=proxy`. The platform reads `<hook version>` from the field `version` of `GET <server>/static/installer-version.json` (existing, public). Without `?v=`, `npx` would run the first installer it cached for that address again and again. The `version` of the M2M status route is the server version and does not fit here.

## Test coverage plan

- **API contract:** a new family `f28` with a row for every M2M and admin route, added in the chunk that adds the route, each write row also checking its `m2m_log` record; rows for the error answers with `existing`; the test server gets a fixed test hash.
- **Scenario:** one new file, `s-m2m-01` (new feature, no existing scenario covers it), with the document's provisioning flow through the real generator, installer and hook. It needs its own server starts (no variable, malformed value, two tokens, restart after "off"). No scenario can do that today, so `startStand` learns to take extra env values and to restart on the same schema from inside a scenario. The file runs in mode A, tagged `@serial`.
- **Stand env:** the stands of all modes get a fixed test hash, so that the per-mode steps below can create users.
- **Scenario steps in existing files:** `s-auth-07` (first sign-in of a created user per mode; the emailed link confirms in `password-confirm`), `s-auth-10` (Cognito), `s-inst-01` (no terminal, no `.claude/`), the tour screen registry (admin tab).
- **Algorithm:** rows in `auth-startup-config.json` for `M2M_TOKEN_HASHES` and in `release-assets.json` for the new zip entries, with both docs updated.
- **Not automated:** first sign-in in `azure-oauth`, which has no stand. It uses the same find-by-email code as mode `none`.

## Visual/UX notes

- Follow the two wireframes. The M2M tab is the last admin tab and is shown only when `configured` is true.
- Reuse the admin card, table, switch and confirmation dialog. Turning the switch off asks for confirmation, because it stops the platform; turning it on does not.
- Refused rows show the reason and the count, for example "Wrong token · 14 calls". Switch rows show the admin.
- The log loads older pages with the "Older" link and has an empty state.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Schema and settings store | 3 | first |
| 2 | Ambient transaction | 4 | independent of 1 |
| 3 | Token check and switch | 6 | needs 1 |
| 4 | M2M log and admin API | 6 | needs 1–3 |
| 5 | Users and API keys | 6 | needs 4 |
| 6 | Teams, members and repositories | 6 | needs 4 |
| 7 | Settings routes | 5 | needs 5, 6 |
| 8 | Client: M2M admin page | 4 | needs 4 |
| 9 | Hook installer without a terminal | 3 | independent |
| 10 | Generator, document and release kit | 5 | needs 3–7, 9 |
| 11 | Product documentation | 3 | needs 1–10 |
| 12 | Cross-cutting contract and algorithm rows | 3 | needs 3–10 |
| 13 | Scenarios | 6 | last |

### Chunk 1 — Schema and settings store
The tables and the general settings store exist.
Where: `server/src/database`, `server/drizzle/migrations`, `server/src/server-settings`
- [ ] `m2m_log` and `password_reset_tokens.emailed` match External surface, with comments and a regenerated DB state
- [ ] `server_settings` and `ServerSettingsService` match External surface and Architecture decisions; if GH-268 has already added them, they are reused and not created again
- [ ] The migration runs on a clean and on an existing DB

### Chunk 2 — Ambient transaction
Existing services can take part in one outer transaction without signature changes.
Where: the database module; side effects in `server/src/teams`, `secrets`, `admin`, `api-keys`, `auth`, `logs/repositories.service.ts`
- [ ] `runInTransaction` and `afterCommit` have the signatures and behaviour in Architecture decisions; a rollback drops the deferred work
- [ ] Every side effect listed in Architecture decisions goes through `afterCommit`, and UI and hook routes behave as before
- [ ] No background work started by the services M2M uses keeps the transaction's handle
- [ ] One shared unique-violation helper is used in the services M2M calls

### Chunk 3 — Token check and switch
A valid token reaches the M2M API, and nothing else does.
Where: new `server/src/m2m`, middleware wiring in `app.module.ts`, the startup configuration check, the API-key throttle
- [ ] Missing, wrong, throttled, switched-off and unconfigured calls get the answers and the order in Architecture decisions, before the body is parsed
- [ ] Several hash values work side by side; a malformed value stops the start with a message that names the variable and does not contain the value
- [ ] `GET /status` answers as in External surface
- [ ] M2M routes ignore cookies and other credentials, and the M2M token is refused on all other routes
- [ ] Both env vars are in `server/.env.example` and `release-template/.env.example`
- [ ] The contract test server runs with a fixed test hash, and the `f28` family exists with the status route

### Chunk 4 — M2M log and admin API
Every change and refusal is recorded, and an admin can read the log and use the switch.
Where: `server/src/m2m`, the exception filter, `server/src/sessions` (retention tick)
- [ ] A change and its record are committed together: when the record cannot be written, the change is rolled back and the call fails
- [ ] Every failed call with a valid token has one record, including body-parser, validation and unknown-route errors; successful reads and calls that change nothing have none
- [ ] Refused calls are combined per address, reason and 10-minute window across workers, within the cap, and shutdown writes the rest
- [ ] No record contains a token, an API key or a password link
- [ ] The three admin routes work as in External surface and have contract rows, refuse non-admins, and each switch is recorded with the admin
- [ ] Records older than `M2M_LOG_RETENTION_DAYS` are deleted even when the session purge fails

### Chunk 5 — Users and API keys
The platform creates and manages accounts and their hook keys.
Where: `server/src/m2m`, `server/src/admin`, `users`, `auth`, `api-keys`
- [ ] The user and API-key routes behave as in External surface, including paging, filters and the 409 answers with `existing`, and have contract rows
- [ ] While there is no admin, creating a `user` answers 409 `no_admin_yet`; the last active admin cannot be demoted or disabled, also under concurrent calls
- [ ] A person created through M2M signs in to the same account by the path in the FR-6 table, and an emailed link confirms the email in `password-confirm`
- [ ] An email change follows the rules of FR-11 in every auth mode
- [ ] After a rotation or revocation the old key value is refused in every worker; `vscode` keys are never listed, issued, rotated or revoked
- [ ] The admin panel's own user actions behave as before

### Chunk 6 — Teams, members and repositories
The platform builds teams and connects repositories.
Where: `server/src/m2m`, `server/src/teams`, `server/src/logs/repositories.service.ts`
- [ ] The team, member and repository routes behave as in External surface, including the 409 answers with `existing`, and have contract rows
- [ ] A member can be added with flags and an acknowledgement; a wrong mode answers 409 `access_mode_mismatch`; without an acknowledgement the member stays unacknowledged
- [ ] The rules for the team-row lock and for pending invitations in Architecture decisions hold
- [ ] A repository can be linked to a team or added to a user before any upload, and the first upload uses the same row; addresses that are not remote answer 400
- [ ] Repeating a create, link or equal update changes nothing
- [ ] No response contains session counts or other session data

### Chunk 7 — Settings routes
Every setting of FR-9 can be read and changed at each of its levels.
Where: `server/src/m2m`; repository settings and tool monitoring in `server/src/logs`; `logs/budgets`; `server/src/secrets`
- [ ] The team, team-repository and user-repository settings routes exist as in External surface, with the validation of the UI routes and with contract rows
- [ ] Team-repository settings work for a link nobody has uploaded yet
- [ ] Responses leave out the fields named in External surface
- [ ] The UI shows each change; a budget changed through M2M shows `M2M <token id>` in its event log
- [ ] An equal update changes nothing, and a changed configuration recomputes statistics as in Architecture decisions

### Chunk 8 — Client: M2M admin page
An admin sees tokens, actions and the log, and uses the switch.
Where: `client/src/viewer/pages/admin`, `tab-ids.ts`, `api.ts`, admin models
- [ ] The tab matches the wireframes in both states and is absent when M2M is not configured
- [ ] The switch works as in Visual/UX notes, and the log shows the new record
- [ ] The log pages through older records and shows calls, refusals and switches as in Visual/UX notes
- [ ] A direct link to the tab without a configured token leads to the default admin tab

### Chunk 9 — Hook installer without a terminal
The installer never waits for an answer when nobody can give one.
Where: `artisyn-hooks-installer`, `hook/INSTALL_HOOK.md`
- [ ] Without a terminal the documented command completes in a repository without `.claude/` and asks nothing; with a terminal the question is still asked
- [ ] The hook version is raised, and the documented command with `?v=<hook version>` runs the new installer on a machine that has an older one cached
- [ ] The installer package and the dogfooded copy are rebuilt, and the install document describes the behaviour

### Chunk 10 — Generator, document and release kit
An operator generates a token and integrates a platform with nothing but the kit.
Where: new `m2m/`, `scripts/release-kit.js`, the release workflow
- [ ] `m2m/` has its own `package.json`, and its build gives one file that runs without `npm install` and prints what External surface says
- [ ] `m2m/README.md` covers everything FR-4 and FR-15 ask for: generating, installing, rotating and revoking, the ordered calls for a new user, the installer command, the steps left to the person, the security rules and the responsibility for consent
- [ ] `m2m/README.md` describes every route with its request, response and error codes, the compatibility rule, and how to run the generator in the Log Hub image when the host has no Node.js
- [ ] The release zip contains the `m2m/` folder; loose assets are unchanged
- [ ] The new package is covered by the same CI dependency scans as the other packages

### Chunk 11 — Product documentation
Admins and developers find how M2M works.
Where: `user-docs/`, `docs/knowledgebase/`
- [ ] The user docs describe the env vars, the M2M page, the switch, the log and its retention, and the in-app help contains them
- [ ] The KB articles on authorization, account flows, endpoints, DB, retention, release and twins match the change; the ambient transaction and its `afterCommit` rule are described
- [ ] The KB index is updated

### Chunk 12 — Cross-cutting contract and algorithm rows
The rules that belong to no single route have their rows.
Where: `server/test/contract`, `docs/algorithm-examples`, the two algorithm docs
- [ ] The refusal order, the refusal of the M2M token on other routes, and the refusal of other credentials on M2M routes have contract rows
- [ ] The rollback of a change whose log record cannot be written has a contract row
- [ ] The rows for `M2M_TOKEN_HASHES` and the release zip exist, and their docs match

### Chunk 13 — Scenarios
The acceptance criteria are proven end to end.
Where: `tests/scenarios`, `scripts/scenarios`
- [ ] A scenario can start a stand with its own env values and restart it on the same schema, and no process is left behind
- [ ] `s-m2m-01` follows the document from the generator to a session visible in the team, in a repository without `.claude/`
- [ ] It also covers rotation with two tokens, a missing and a malformed variable, a restart after "off", a repeated provisioning run, and the log on the admin page
- [ ] The steps in existing scenarios from the Test coverage plan exist and pass
- [ ] The tour screen registry knows the M2M tab
- [ ] AC-1 to AC-17 are each covered by a named row or step, except the `azure-oauth` sign-in
