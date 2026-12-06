# Implementation Plan: Security Hardening Before the Public AWS Deploy

> **2026-12-05 (latest): breaking parts reverted and follow-ups folded by the product owner.**
> - The container runs as root again, as in 1.5: no `USER node`, no `app-data-owner` compose step,
>   no `read_only` in the shipped compose. Only the RDS CA bundle and the `.dockerignore` changes
>   of Chunk 13 remain. Non-root / read-only is documented as an operator option.
> - Hook 3.5.0 reads `serverUrl` / `apiKey` from both config files again (local wins); only a
>   fresh `install` writes `serverUrl` to `log-hub.local.json`; `install` / `upgrade` never touch a
>   tracked value. `requireHttps` stays local-only. Chunk 12's first item is dropped in that part.
> - No follow-up task folders (Chunk 14 item F1…F6 dropped): the six were deleted and merged into
>   `docs/potential-security-hardening.md`. References to "follow-up F4" etc. below mean its sections.

> **2026-12-05: FR-5 dropped by the product owner.** The per-member consent for showing a
> member's sessions on a repository to a team was built and then removed completely: no
> `team_repo_consents` table (migration `0102_drop_team_repo_consents_and_security_events` drops
> the one 0101 created), no consent routes, no consent time window, no consent UI, no covered
> repositories in `pending-disclosures`. Team reads keep FR-1/FR-2: rows owned by current members
> (`logs/team-member-repos.sql.ts`). Plan items below that only served FR-5 are marked
> *(dropped 2026-12-05)*.

> **2026-12-05 (later): more parts dropped by the product owner** and removed completely (code,
> env vars, docs, tests):
> - the `security_events` table and `SecurityEventsService`: each security event is now one
>   masked warn line from `logSecurityEvent()` (`server/src/common/security-event-log.ts`),
>   nothing is written to the DB; migration 0102 also drops `security_events`;
> - the FR-13 absolute session lifetime (`SESSION_ABSOLUTE_LIFETIME_HOURS`, `sess.createdAt`);
>   user disable / enable stays;
> - FR-18: `DB_STATEMENT_TIMEOUT_MS`, `DB_POOL_ACQUIRE_TIMEOUT_MS` and the 503 mapping, the
>   request-path / background split (`runOutsideRequest`), and `ANALYTICS_MAX_RANGE_DAYS` with
>   its analytics/report 400s (a reversed range is again not checked, as before the task).
> Plan items below that only served these parts are marked *(dropped 2026-12-05)*.

> **2026-12-05 (later still): the FR-31 version part dropped by the product owner.**
> `GET /health/version` and `GET /static/build-info.json` are public again, exactly as before the
> task (`build-info.json` is a plain static file again, not a `HealthController` route); the 401
> for anonymous callers and its tests and docs were reverted. The cached `/health` DB probe and
> FR-15 `no-store` stay. Plan items below about the version 401 are struck through.

## TL;DR

- **Three small shared server modules, no new dependency:**
  - `common/secure-config.ts`: flag and limits, built on the existing `env-int.ts`;
  - `common/bounded-counter.ts`: a fixed-capacity per-source counter;
  - `security-events/`: a writer for the new `security_events` table *(dropped 2026-12-05)*: security events are only logged.
  Rejected: reusing `rate-limiter-flexible`'s `RateLimiterMemory`, as the existing login limiters do. It has no capacity bound, and FR-33 requires one.
- **One gate flag, one limits table.** `REQUIRE_SECURE_CONFIG=true` is "public mode". Every new limit has one env var with a default that changes nothing for existing installs, a public value and a hard clamp (table in External surface → Other); part B (FR-26) reuses the same names. Rejected: a separate "profile" file. It would be a second config mechanism.
- **Tenant isolation is a server-side filter rewrite, not a new mechanism.** Team-context reads go through the existing choke points (`resolveRepoIds`, `resolveTeamScope`, `resolveSessionLogsAccess`, `buildSessionListConditions` and the four SQL copies of the URL → repo-ids widening). They keep only repository rows owned by current members, and every "not yours" answers 404. (The consent and time-window filter of FR-5 was dropped on 2026-12-05.)
- **New DB objects (additive, metadata-only):**
  - tables `team_repo_consents` and `security_events` *(both dropped 2026-12-05; migration 0102 drops them)*;
  - columns on `users`: provider binding, `disabled_at`, `disabled_by`;
  - columns on `api_keys`: `format_version`, `part_b_hash`, `part_b_salt`.
  Poison uploads reuse the existing `attempts` → `failed`; there is no queue schema change.
- **Two-part API keys `<slug>-<partA>-<partB>`** (26 base36 characters each, 134.4 bits each), with argon2id on partA and salted SHA3-256 on partB, both from Node's built-in `crypto` and the `argon2` package already in the repo. Format-1 keys keep working. No new dependency.
- **The ingest key check moves into a middleware that runs before any body read.** Inflate becomes a stream with a size cap and a ratio cap of 100, enforced past 16 MiB inflated. The cap comes from a measurement: the highest real ratio seen was 36.6, and a current hook may legitimately reach 128:1 below 16 MiB. `uploadId` must be a UUID, and staging paths are checked for containment.
- **Signed short-lived cookie for Cognito state** (HMAC with the existing session secret) instead of an `auth_sessions` row. Accounts are bound to `iss`+`sub`, and `COGNITO_ALLOWED_PROVIDERS` / `COGNITO_PROVIDER_EMAIL_DOMAINS` enforce the IdP on the ID token.
- **The FR-14/FR-34 startup rules get their own Log-Hub-only algorithm doc and rows file** (`secure-config-gate`). Rejected: adding rows to `auth-startup-config.json`. Work Hub's Rust twin runs those rows and would fail.
- **Single ECS task is the topology (FR-17).** No shared storage and no LISTEN/NOTIFY. Key revocation across tasks and workers is a 60 s cache TTL with a cheap row re-check.
- **External surface:**
  - new routes: user disable/enable, clear identity binding (key rotate and the FR-5 consent routes were built, then dropped on 2026-12-05);
  - changed behaviour:
    - `DELETE /teams/:id/repositories/:repoId` becomes unlink-only;
    - 403 → 404 for non-members and "not yours";
    - ~~`/health/version` answers 401 to anonymous callers~~ *(dropped 2026-12-05)*;
  - new env vars, as listed in the table;
  - session cookie renamed to `__Host-loghub.sid` when it is Secure;
  - ingest/hook API: new 400/401-before-body/413/415/429 answers that no released hook triggers with valid input;
  - hook version bump: config bound to the installed root, `requireHttps`, no unapproved MCP probes, personal skill and MCP bodies sent as metadata only (the server accepts both shapes).
  Old hooks keep working; details in External surface.

## Reference

- Requirements: [requirements.md](requirements.md)
- Research: `research/ingest-limits.md` (measurements, `type` union, FR-31 consumers). `research/findings-1.md` was deleted on 2026-12-05 (it named internal systems and open findings in a public repo).
- FR-25 decision per finding: in the gitignored `docs/security-audit/2026-12-04-sec-decisions.md`. Follow-ups F1…F6 are listed there.

## Architecture decisions

**Shared infrastructure**

- A new `server/src/common/secure-config.ts` is the single place that reads `REQUIRE_SECURE_CONFIG` and resolves each limit in the table: explicit env value, else the public value under the flag, else the default, then clamped. Every chunk reads limits through it.
  - Contract: `isSecureMode(): boolean`; `resolveLimit(name: LimitName): number` (0 = off).
  - It reads integers through the existing `common/env-int.ts`, not a third env reader.
- A new `server/src/common/bounded-counter.ts` gives FR-33's fixed-capacity structure. It is used by the request-rate tracker, the failed-key throttle and the anonymous 401/404 counters.
  - It holds an LRU of at most `RATE_TRACKER_MAX_SOURCES` source keys per worker, with per-window counts that expire.
  - The source key is `clientIp()` resolved through `TRUST_PROXY`. IPv6 addresses are grouped by /64.
  - Contract: `hit(key): {count, windowResetAt}`, `peek(key)`, `size()`.
  - The request-rate tracker becomes per-second buckets over its window instead of one timestamp per request.
  - 429 answers reuse the existing `TooManyRequestsException` and the `Retry-After` handling in `HttpExceptionFilter`.
  - The existing `LoginBackoffService` and `AuthRateLimitService` (`rate-limiter-flexible`, unbounded maps) stay as they are. They guard password-mode login and email routes, which the public cognito-oauth instance does not serve. Moving them onto `bounded-counter` is part of follow-up F4.
- *(dropped 2026-12-05)* A new `server/src/security-events/` module writes persistent security events. (Now: `logSecurityEvent()` in `common/security-event-log.ts` writes only the masked log line, same kinds.)
  - Contract: `SecurityEventsService.record({kind, actorUserId?, targetUserId?, ip?, detail})`.
  - It also writes one masked app-log line, as today.
  - `kind` values: `user_disabled`, `user_enabled`, `email_renamed`, `cognito_provider_refused`, `cognito_subject_mismatch`, `idp_binding_cleared` (`api_key_rotated` dropped with the rotate route; the 0101 column comment still lists it as an example).
  - There is no read route in this task. Admins query the table; the KB says how.

**Ingest (FR-7 … FR-10)**

- FR-7 is an `ApiKeyPrecheckMiddleware` on `LOG_INGEST_ROUTES` and `HOOK_API_ROUTES`. It is registered before the inflate and parser middleware and wrapped in `throwMiddlewareErrors()`.
  - It validates the key through `ApiKeysService.validateApiKey` and stores the result on `req`. `ApiKeyAuthGuard` reuses the stored result instead of validating again.
  - It answers 401 without touching the body.
  - Session and passport middleware are skipped on those routes, because they authenticate by key only.
- FR-8 replaces `gunzipSync` with a `createGunzip` stream and a running byte count.
  - Over the inflated limit → 413.
  - Over the ratio cap once past 16 MiB inflated → 413.
  - A declared `Content-Encoding` other than `gzip`/`identity` on ingest routes → 415.
- FR-9 staging lives in per-user subdirectories of the staging dir. A single `resolveStagingPath(userId, name)` helper throws when the resolved path leaves the staging dir, and every read, write, unlink and list goes through it.
  - Existing flat staged files are still read through the same helper's legacy branch until they drain.
  - It never moves or rewrites files.
- FR-10 validates the metadata:
  - `type` must be in the union of what released hooks send: `artisyn`, `claude`, `claude-subagent`, `claude-otel`, `tool-calls` (measured, see research);
  - `sessionId` must match `^[A-Za-z0-9._:@-]{1,255}$`;
  - a 400 message names the field;
  - no real hook can trigger these 400s, so the hook's "unknown 400 ⇒ stop gzip" latch is not hit.
  - Reclaiming an expired lease counts as an attempt: `reclaimExpiredLeases` increments the existing `attempts`. A row that reaches `UPLOAD_QUEUE_MAX_ATTEMPTS` this way goes to the existing `failed` status with `last_error = 'quarantined: lease lost N times'`, so it is never claimed again.
  - There is no new column, enum value or env var. Rejected: a separate `reclaim_count` and a `quarantined` status. `attempts` already is the retry budget; it only missed lost leases.
- The SEC-25 git-commit counter regex becomes a linear token scan with a length cap. It has no algorithm doc, so a scenario step pins it.

**API keys (FR-29, FR-16)**

- Format 2 is `slug(6)-partA(26)-partB(26)`, from `[a-z0-9]` with rejection sampling (no modulo bias).
  - Validation splits on `-`: three parts means format 2, two parts means format 1.
  - Format 2: look up by `slug`, constant-time compare of salted SHA3-256(partB), then argon2id(partA) only on a match.
  - Format 1: unchanged.
- `hashApiKeyPart` keeps today's cheap argon2 parameters. `hashPassword` gets OWASP parameters (m = 19 456 KiB, t = 2, p = 1), with `needsRehash` and a rehash on successful password login.
- The key cache entry gets a 60 s TTL (`API_KEY_CACHE_TTL_SECONDS`). On expiry it re-checks the row by key id (revoked, expiry, user `disabled_at`), never with a hash compare. Same-task workers keep the existing IPC invalidation.
- The failed-key throttle counts only requests whose key failed validation, keyed per source. Over `API_KEY_FAIL_LIMIT` per 10-minute window it answers 429 with `Retry-After`. It logs one aggregated line per window. A valid key is never throttled.
- No rotation route (decided 2026-12-05, after implementation): a `POST /api-keys/:id/rotate` was built and then removed as redundant with Generate — it only saved typing a name and an expiry, and because names are unique per user it had to rename the old key to `… (old)`. Format-1 keys are only marked "old format" (badge + banner); a user who wants a format-2 key generates a new one and deletes the old.

**Auth, sessions, accounts (FR-11 … FR-14, FR-30, FR-34, FR-35)**

- FR-30: `start()` writes state, nonce and the PKCE verifier into an HMAC-signed cookie `lh_cognito_tx` with the existing session secret. The cookie lasts 10 min and is HttpOnly, `SameSite=Lax`, `Path=/api/v1/auth/cognito` and Secure when the request is Secure.
  - `callback()` refuses a missing, expired or bad-signature cookie before any token call.
  - No `req.session` write happens before login.
- FR-34 and FR-11 checks run in `verifiedClaimsForCode`, after the signature checks:
  1. the provider must be allowed (`identities[].providerName`, or `COGNITO` for a token without `identities`);
  2. the email domain must be bound to that provider;
  3. the email must be ASCII;
  4. the `email` claim fallback is used only when `COGNITO_EMAIL_FALLBACK=true`, and then requires `email_verified=true`.
- FR-11 subject binding, in order:
  1. look up by (`idp_issuer`, `idp_subject`);
  2. otherwise look up by email: an account bound to another subject is refused (`cognito_subject_mismatch`), and an unbound account is bound now;
  3. a new user is created already bound.
  - The bootstrap contact admin binds the same way on its first sign-in.
  - Recovery: when the IdP re-creates a user with a new `sub`, an admin clears the binding (`clear-identity-binding`), and the next sign-in binds again.
  - A bound user whose email claim changes still signs in by subject. The stored email is not rewritten.
- FR-35: the cookie name is chosen per request. A Secure request gets `__Host-loghub.sid` with `Path=/` and no `Domain`; otherwise `connect.sid`.
  - Both names share one store and one constant module (`session-cookie.ts`).
  - The guard, the logout and the exception filter read and clear by that constant.
  - A Secure response that sees an old `connect.sid` clears it.
- FR-13:
  - *(dropped 2026-12-05)* The absolute lifetime uses `sess.createdAt`, which is set at login. A session without it is stamped on its first request after the upgrade, so nobody is signed out by the upgrade.
  - `deserializeUser` rejects sessions of disabled users (and, *(dropped 2026-12-05)*, sessions past `SESSION_ABSOLUTE_LIFETIME_HOURS`).
  - Disabling revokes the user's sessions through `deleteAllSessionsForUser` and invalidates keys through `apiKeyCache.deleteByUserId` plus the IPC.
  - The Cognito callback, identify and password login refuse disabled users:
    - identify and password login answer `403 {message: 'account_disabled'}`, a 403 because the client force-logs-out on any 401;
    - the Cognito callback redirects with `?error=disabled`.
  - Admins cannot disable themselves or the last active admin.
- FR-12: in `azure-oauth` and `cognito-oauth`, admin email rename is refused with 409 and a message naming the reason. In the other modes:
  - self-rename and renaming to the acting admin's own email are blocked;
  - every rename revokes the renamed user's sessions and logs `email_renamed`.
- FR-14 checks run under `REQUIRE_SECURE_CONFIG=true`:
  - `AUTH_MODE` unset or `none`;
  - `COOKIE_SECURE=false`;
  - `SESSION_SECRET` shorter than 32 characters or in the known-secrets list;
  - `PUBLIC_BASE_URL` not https;
  - `AUTH_MODE=cognito-oauth` without `COGNITO_ALLOWED_PROVIDERS`.
  - Any of these refuses startup with one message per failed rule.
  - These rules are the new `secure-config-gate` algorithm, Log-Hub only.

**Tenant isolation (FR-1 … FR-6)**

- A team-context repo set is the team's linked URLs ∩ repositories owned by users who are current members (`logs/team-member-repos.sql.ts`). Each member must also be **visible:** passed the disclosure acknowledgement, as today, and the transparent-team rule of FR-2. The `[repoId]` fallback is removed everywhere.
- *(dropped 2026-12-05)* FR-5 per-member consent per link and its session-time window (max(`joined_at`, link `added_at`)) are not part of the task any more; every current member's whole history on a linked URL is visible under the team's access mode.
- FR-3: linking a URL is refused (409, message as in the wireframe) unless a current member owns a repository row with that normalized URL (`toTeamRepoUrl`). Admin-only team creation is not added (open product question; can be added later without schema change).
- FR-4: unlinking removes only the `team_repositories` row, its team-scoped config and budgets (the existing `unlinkTeamRepository`). `removeTeamRepository`'s data purge is deleted. Purging stays with the data owner's own repository delete and the admin repo tools.
- FR-6: unknown id and "not yours" both answer 404 with the same body, on repository, session, team and job routes.
  - "Not yours" means not the owner, not a member of the team, or a repo outside the team's member-owned set.
  - A member whose role is too low (plain member on owner-only or manager-only routes) keeps 403. The client relies on that answer in the budgets, home and hook-state views.
  - This covers SEC-51 (export/import job owner check), SEC-60 (existence oracles) and SEC-66 (a non-numeric id gives 404, not 500).
  - Team guards answer 404 to non-members.

**Platform (FR-15, FR-18, FR-28, FR-31, FR-32, FR-23)**

- FR-15: `security-headers.ts` sets `Cache-Control: no-store` on `/api/*` and `/health*`, overriding the parts route's `private, no-cache`.
- FR-31:
  - `/health` answers from a DB-status result cached for 5 s, refreshed by at most one in-flight probe.
  - ~~`/health/version` and `/static/build-info.json` answer 401 to anonymous callers.~~ *(dropped 2026-12-05: both stay public)*
  - The stand readiness poll uses `/health`.
- FR-32:
  - The exception filter logs anonymous 401/404 as one aggregated count line per window (via `bounded-counter`).
  - Logged URLs are truncated to 512 characters with control characters escaped.
  - The Cognito `error` value outside the OAuth error-code allow-list is logged as `other`.
  - The daily file stream also rotates at `LOG_FILE_MAX_MB` into `app-YYYY-MM-DD.N.log`, which the retention sweep already counts.
- FR-18: one pool. *(dropped 2026-12-05)* — none of the following exists:
  - A client acquired inside an HTTP request context (the existing request-context ALS) gets `SET statement_timeout` to `DB_STATEMENT_TIMEOUT_MS`.
  - A client acquired outside a request — queue workers, recomputes, export/import, retention, migrations on their own pool — gets `0`. The value is cached per client, so there is no extra round trip when it is unchanged.
  - The acquire timeout (`DB_POOL_ACQUIRE_TIMEOUT_MS`) maps to 503 with `Retry-After`.
  - Analytics requests with `end < start` or a span over `ANALYTICS_MAX_RANGE_DAYS` get 400.
- FR-28: the latest hook version is the bundled `installer-version.json` only. The installer route stops writing `latest-hook-version.json`, and a stale file is ignored.
- FR-23: the server strips bodies of user- and plugin-scope skills, commands, workflows, untracked rules and user-scope MCP configs from the harness snapshot and system context for any viewer who is not the session owner. This covers the session view, the parts and the export. It is a projection on read, following the `team-scope.ts` pattern; stored data is unchanged.

**Hook and installer (FR-19 … FR-22, SEC-70)**

- The installed root is resolved as:
  1. `ARTISYN_PROJECT_ROOT`;
  2. else the git root containing the running script, for a repo-local install;
  3. else `CLAUDE_PROJECT_DIR`.
  Config is read only from that root. `serverUrl` and `apiKey` come only from `log-hub.local.json`. The tracked `log-hub.json` supplies only `telemetryDir` and the model keys, after validation.
- `telemetryDir` must resolve inside the installed root: no UNC path and no absolute path outside it.
- The http check, shared by hook and installer:
  - a non-loopback `http://` gives one warning per session;
  - it is refused only when `requireHttps: true` is in `log-hub.local.json`, which the installer writes when installing from an https server.
- A project-scope MCP server is probed only when Claude Code itself would start it:
  - it is approved by `enabledMcpjsonServers` or `enableAllProjectMcpServers` in any settings scope Claude Code honours (user, project `.claude/settings.json`, local `.claude/settings.local.json`, managed);
  - and it is not in `disabledMcpjsonServers` in any of them.
  This is the same reading of approval as AgentBook's MCP sign-in (`docs/knowledgebase/algorithms/agentbook-mcp-signin.md`, rule 11, merged in PR #197). Approval through the project's own settings is honoured because Claude Code honours it, so the hook starts nothing that Claude Code would not.
  Probes run with `shell:false` and a minimal env (PATH, HOME/USERPROFILE, SystemRoot, TEMP).
- Model names must match `^[A-Za-z0-9._:\[\]-]{1,100}$`. `claude` on Windows is spawned through the installer's existing `cmd.exe /d /s /c` self-quoting pattern, never `shell:true`.
- The hook uploads metadata only (name, scope, path hash, size) for the FR-23 categories.
- The installer escapes control characters in any server reply before printing it.

**Container (SEC-34, SEC-56, SEC-58)**

- The runtime image runs as `node`, and the code tree is root-owned and read-only.
- Data paths stay exactly where they are today: `/app/dist/upload-queue`, `/app/dist/export-import`, `/app/dist/logs` and the part cache under the staging dir. These are the mount points the shipped compose file uses, and they are already outside `dist/public`.
  - The image creates those directories owned by `node`, so a fresh named volume inherits that owner.
  - An existing volume that root owns needs a one-time `chown`, which the release notes give.
  - Rejected: moving to `/data/*`. An upgrade that kept the old compose file would write to unmounted paths and strand staged uploads.
- The RDS CA bundle ships at a fixed path in the image.
- `.dockerignore` excludes env files, staging and cache dirs, pgdata and `tmp/`.

## External surface

**API**

| Change | Method + path | Request → response | Auth | Backward compatible? |
|---|---|---|---|---|
| New | `POST /api/v1/admin/users/:id/disable` | — → `204`; `409` self / last admin; `404` unknown | admin session | Additive |
| New | `POST /api/v1/admin/users/:id/enable` | — → `204`; `404` unknown | admin session | Additive |
| Changed | `PATCH /api/v1/admin/users/:id/email` | Unchanged body. New `409 {message}` in OAuth modes, on self-rename and on rename to the acting admin's email. Revokes the target's sessions | admin session | Yes for password modes; OAuth rename was the takeover path |
| Changed | `GET /api/v1/admin/users` | Each user gains `disabledAt: string\|null`, `disabledBy: {id,email}\|null`, `idpBound: boolean` | admin session | Additive fields |
| Changed | `GET /api/v1/api-keys` | Each key gains `formatVersion: 1\|2` | session | Additive |
| Changed | `POST /api/v1/api-keys` | The created key has format 2 (`<slug>-<26>-<26>`) | session | Hooks treat the key as opaque; a server rolled back before this release rejects format-2 keys (release notes) |
| Changed | `POST /api/v1/auth/identify`, password login | New `403 {message: 'account_disabled'}` for a disabled user | anonymous | Only disabled users, a new state |
| New | `POST /api/v1/admin/users/:id/clear-identity-binding` | — → `204`; clears `idp_issuer`/`idp_subject` so the next Cognito sign-in binds again; logs `idp_binding_cleared` | admin session | Additive; the recovery path when the IdP re-creates a user with a new `sub` |
| Changed | `GET /api/v1/teams/:teamId/repositories` | Same shape; `sessionCount` counts current members' sessions on the URL | team member | Yes |
| Changed | `POST /api/v1/teams/:teamId/repositories` | New `409 {message}` when no current member has uploaded data for the URL | team owner | Refuses only links that exposed foreign data |
| Changed | `DELETE /api/v1/teams/:teamId/repositories/:repoId` | Now unlink-only (same effect as `…/:repoId/link`); `204` | team owner | Same route and status; no data is deleted any more (FR-4) |
| Changed | Every team-context and object read (`?teamId=` on repository, session, logs, parts, delta, analytics, reports, OTEL, tool-monitoring, hook-state, summary, export routes; export/import job routes; team guards) | Only member-owned rows. A non-owner, a non-member or a repo outside the member-owned set answers `404` where it was `403`; a member with too low a role keeps `403` | unchanged | Only the non-member / not-yours answer changes; the client's role-based 403 handling (budgets, home, hook state) is untouched |
| Changed | `GET /api/v1/auth/cognito`, `GET /api/v1/auth/cognito/callback` | Sets and reads the `lh_cognito_tx` cookie instead of a session row. The callback redirects to the login page with `?error=state` / `provider` / `subject` / `email` / `disabled` on refusal | anonymous | Sign-ins started before the upgrade fail once with `state` |
| Changed | `POST /api/v2/logs*`, hook API routes | `401` before the body is read. `415` for `Content-Encoding` other than gzip/identity. `413` over the inflated limit or ratio cap. `400` for a non-UUID `uploadId`, an unknown `type` or a bad `sessionId`. `429` + `Retry-After` for a source over the failed-key limit | API key | Every released hook sends a UUID, an allowed `type`, a valid `sessionId` and gzip/identity (measured) |
| Changed | `GET /health` | Same shape; DB status cached ≤ 5 s | anonymous | Yes |
| ~~Changed~~ | ~~`GET /health/version`, `GET /static/build-info.json`~~ | ~~`401` anonymous; unchanged for a signed-in user~~ *(dropped 2026-12-05: both stay public, unchanged)* | ~~session~~ | — |
| Changed | All `/api/*`, `/health*` | `Cache-Control: no-store` | — | Yes |
| *(dropped 2026-12-05)* | Analytics routes | `400` when `end < start` or the span is over `ANALYTICS_MAX_RANGE_DAYS` (off by default) | unchanged | Off unless public mode |
| Changed | Session views, parts, export | Harness snapshot and system context bodies of the FR-23 categories are stripped for non-owners | unchanged | Teammates lose only those bodies |
| Changed | `GET /static/artisyn-hooks-installer.tgz?v=` | `v` is ignored for the latest-version baseline; the tarball is still served | anonymous | Yes |

**DB** (one hand-written migration file, plus a journal entry and `COMMENT ON`; additive only, no session or log rows touched)

| Object | Definition | Existing rows |
|---|---|---|
| `users.idp_issuer` | `text NULL` | NULL; bound on the next Cognito sign-in |
| `users.idp_subject` | `text NULL`; unique index on (`idp_issuer`, `idp_subject`) `WHERE idp_subject IS NOT NULL` | NULL |
| `users.disabled_at` | `timestamptz NULL` | NULL (enabled) |
| `users.disabled_by` | `integer NULL REFERENCES users(id) ON DELETE SET NULL` | NULL |
| `api_keys.format_version` | `smallint NOT NULL DEFAULT 1` | 1 |
| `api_keys.part_b_hash`, `api_keys.part_b_salt` | `text NULL` (set only for format 2) | NULL |
| table `team_repo_consents` *(dropped 2026-12-05)* | Created and backfilled by 0101, which was already applied on the dev DB and a pre-release server, so it is not edited; `0102_drop_team_repo_consents_and_security_events` drops the table | — |
| table `security_events` *(dropped 2026-12-05)*; 0102 drops it | `id bigserial PK`, `at timestamptz NOT NULL DEFAULT now()`, `kind text NOT NULL`, `actor_user_id int NULL`, `target_user_id int NULL`, `ip text NULL`, `detail jsonb NOT NULL DEFAULT '{}'`; index (`at`), index (`target_user_id`); no FK, so events outlive deleted users | Empty |

*(dropped 2026-12-05)* The session `createdAt` lives in the `auth_sessions.sess` JSON, which connect-pg-simple owns, so there is no schema change for it. After the migration, `docs/knowledgebase/db_state.sql` is regenerated (`db-state-update` skill).

**Other**

Env vars. Each one gets a commented line in `release-template/.env.example`. "Default" applies to existing installs; "Public" is the value under `REQUIRE_SECURE_CONFIG=true` unless the var is set explicitly.

| Var | Default | Public | Clamp | FR |
|---|---|---|---|---|
| `REQUIRE_SECURE_CONFIG` | `false` | `true` | bool | 14 |
| `LOGS_MAX_BODY_MB` (existing; now counts inflated bytes) | 2500 | 128 (was 64; raised on 2026-12-05 by the product owner for headroom) | 1…2500 | 8 |
| `LOGS_MAX_GZIP_RATIO` (enforced past 16 MiB inflated) | 100 | 100 | 20…1032 | 8 |
| `API_KEY_FAIL_LIMIT` (failed attempts per source per 10 min) | 30 | 30 | 5…10000 | 29 |
| `API_KEY_CACHE_TTL_SECONDS` | 60 | 60 | 5…600 | 16 |
| `RATE_TRACKER_MAX_SOURCES` (per worker) | 10000 | 10000 | 100…1000000 | 33 |
| `LOG_FILE_MAX_MB` | 50 | 50 | 1…1024 | 32 |
| *(dropped 2026-12-05)* `SESSION_ABSOLUTE_LIFETIME_HOURS` (0 = off) | 0 | 12 | 0…720 | 13 |
| *(dropped 2026-12-05)* `DB_STATEMENT_TIMEOUT_MS` (0 = off; request path only) | 0 | 25000 | 0 or 1000…600000 | 18 |
| *(dropped 2026-12-05)* `DB_POOL_ACQUIRE_TIMEOUT_MS` (0 = off) | 0 | 10000 | 0 or 1000…120000 | 18 |
| *(dropped 2026-12-05)* `ANALYTICS_MAX_RANGE_DAYS` (0 = off) | 0 | 400 | 0 or 1…3650 | 18 |
| `COGNITO_ALLOWED_PROVIDERS` | unset (no check) | required in cognito-oauth | list | 34 |
| `COGNITO_PROVIDER_EMAIL_DOMAINS` (`Provider:domain,…`) | unset | e.g. `DataArt:dataart.com` | list | 34 |
| `COGNITO_EMAIL_FALLBACK` (use `email` when `COGNITO_EMAIL_CLAIM` is missing; requires `email_verified`) | `false` | `false` | bool | 11 |

- **`COGNITO_EMAIL_FALLBACK` is a behaviour change.** Its `false` default turns off today's silent fallback. Cognito mode shipped one release ago, and the live pool maps `custom:user.mail`. Users whose IdP does not map it are refused with `?error=email`, and the release notes name the switch.
- **Cookies:**
  - the session cookie is `__Host-loghub.sid` on Secure requests and `connect.sid` otherwise. Users are signed out once on upgrade when Secure, which the requirements accept;
  - the new `lh_cognito_tx` cookie carries the Cognito state.
- **Hook local config** (`log-hub.local.json`): new optional key `requireHttps: boolean`. It is written by the installer for https installs and absent otherwise, which means warn only.
- **Hook config precedence change.**
  - `serverUrl` and `apiKey` from the tracked `log-hub.json` are ignored, with one warning per session that names `upgrade`.
  - `install` and `upgrade` move a tracked `serverUrl` into `log-hub.local.json`.
  - The installed root replaces the payload-`cwd` git root as the config source.
  - Older hooks are unaffected, and a new hook works against old servers.
- **Hook upload contents (FR-23).** Personal skills, commands, workflows, rules and user-scope MCP configs are sent as metadata only.
  - The server accepts both the old full-body shape and the new metadata-only shape.
  - The hook version is bumped, and the change is recorded in `hook-api-versioning.md`.
- **Hook API contract record.** `hook-api-versioning.md` gains:
  - the allowed `type` list and the `sessionId` pattern;
  - `uploadId` must be a UUID;
  - 415 for `br`/`zstd`;
  - 429 on failed keys;
  - the inflated-size and ratio caps.
- **Files:**
  - `latest-hook-version.json` is no longer written. A stale copy is ignored.
  - Staged uploads move into per-user subdirectories of the staging dir, and legacy flat files are still drained.
  - Log files can gain `.N` size-rotation suffixes.
- **Container:**
  - runs as the non-root `node` user;
  - data paths and mount points are unchanged;
  - the RDS CA bundle is at `/app/certs/rds-global-bundle.pem`, for `sslrootcert=` in `DATABASE_URL`;
  - an existing data volume or bind mount that root owns needs a one-time `chown` to `node`, which the release notes give.
- **Docs and skill:**
  - `user-docs/security-hardening.md` gets the AWS must-have section (FR-26), and the in-app help is regenerated;
  - ~~`release-template/INSTALL.md` describes the `/health/version` change~~ *(dropped 2026-12-05)*;
  - the `security-check` skill's Invariant-1 exception list gains the Cognito GET routes (SEC-67).

## Test coverage plan

- **Algorithm (new doc + rows + table test).**
  - `docs/knowledgebase/algorithms/secure-config-gate.md` + `docs/algorithm-examples/secure-config-gate.json` + a server `*.algo.spec.ts`.
  - It covers the FR-14 rules and FR-34's "required in cognito-oauth under the flag".
  - Rejected: extending `auth-startup-config.json`, because Work Hub's Rust twin runs those rows.
- **Algorithm (rows in existing files):**
  - `log-retention.json` for `.N` size-rotated files;
  - `harness-snapshot.json` for metadata-only personal entries (hook).
- **API contract rows** (`server/test/contract/registry/`):
  - `f06-admin-users`: disable, enable, rename refusals;
  - `f04-api-keys`: `formatVersion`;
  - `f12-team-repos`: link refusal, unlink-only delete, 404 for outsiders;
  - `f14-repositories`: FR-28 row;
  - `f01-infra`: health and version;
  - `f15-ingest`: 401/415/400/413/429;
  - plus the existing rows that expect 403 for "not yours", moved to 404.
- **Scenario steps in existing scenarios:**
  - `repos/s-repo-*` and `sessions/s-slife-10`: foreign `repoId` via own team equals unknown id; a new link shows current members' sessions; unlink removes no data;
  - `auth/s-team-*`: link refusal;
  - `ingest/s-ingest-01/03/04`:
    - anonymous request refused unread; `br`/`zstd` 415; bomb 413; non-UUID `uploadId` 400; unknown `type` 400;
    - quarantine: a row that the stand's DB helper sets to one attempt below the limit, with an expired lease, ends `failed` with the `quarantined:` error after the reclaim;
    - SEC-25: a session with the pathological git command is processed promptly. The counter has no algorithm doc, so this is a scenario step;
  - `auth/s-key-01`: both key formats, half-wrong key refused, 429 burst;
  - `auth/s-adm-02`: disable/enable via UI (the `user_disabled` log line), rename guards; ~~absolute lifetime~~ *(dropped 2026-12-05)*;
  - `auth/s-auth-10` (mode e):
    - foreign IdP refused; native user refused; domain binding; subject mismatch;
    - clearing the binding lets the user sign in again;
    - OAuth-mode rename refused;
    - forged state; no `auth_sessions` rows on a `/cognito` burst;
  - `view/s-sess-12` / `sessions/s-slife-10`: a teammate sees only metadata of the owner's personal skills and MCP configs, including for a session uploaded by a frozen old hook (FR-23);
  - *(dropped 2026-12-05)* an analytics view scenario: with `DB_STATEMENT_TIMEOUT_MS` low on the stand, a long analytics request is cut off while a recompute finishes; with a tiny pool and the acquire timeout, a saturated pool answers 503 (FR-18);
  - ~~`auth/s-auth-07`: anonymous `/health/version` 401~~ *(dropped 2026-12-05; anonymous `/health/version` is 200 again)*;
  - `platform/s-plat-01`:
    - `Cache-Control`;
    - `__Host-` cookie; a same-name cookie for a parent domain does not take over the session;
    - a burst of anonymous 404s adds a bounded number of log lines (FR-32);
  - `hook/s-hook-09`: `?v=` no longer moves the baseline;
  - `hook/s-compat-01`: previous-release hook uploads with a format-2 key;
  - `installer/s-inst-01/02`: tracked `serverUrl` moved, http warning, `requireHttps` refusal, nested repo config ignored, UNC `telemetryDir` rejected;
  - a hook scenario: an unapproved project MCP server is not started, and a bad model name never reaches a shell.
- **Performance:** `npm run perf` on ingest, within the 20 % threshold, including with more than 256 active keys.

## Visual/UX notes

Follow the wireframes in `wireframes/` (`repo-share-consent.svg` and the "Shared by members" column of `team-repositories-unlink.svg` belong to FR-5, dropped 2026-12-05). Deviations:

- The key prefix shown on My API Keys is the FR-29 `<slug>-…` form, not the wireframe's `lh_…`; the wireframe's Rotate button is not built (dropped 2026-12-05).
- The rename action in OAuth modes is shown disabled, with the reason as a tooltip.
- In the restricted-team disclosure, "Which repositories this covers" lists the URLs linked at invite time with the member's session count. It says that history before joining is not shared, and that new links ask again.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | DB schema and migration | 4 | First; everything reads these columns |
| 2 | Secure config gate, limits and security events | 5 | Uses 1 (`security_events`); before every chunk that reads limits |
| 3 | Platform guards: headers, health, logging, counters, DB timeouts | 5 | Uses 2 |
| 4 | API keys: format 2, throttle, TTL, rotate, password hashing | 5 | Uses 1, 2, 3 (bounded counter) |
| 5 | Ingest pipeline hardening | 6 | Uses 2, 4 (precheck reuses key validation) |
| 6 | Cognito sign-in: signed state, provider and subject binding | 4 | Uses 1, 2 (security events) |
| 7 | Sessions and accounts: cookie, lifetime, disable, rename | 5 | Uses 1, 2 (security events), 4 (key cache) |
| 8 | Tenant isolation in team reads | 5 | Uses 1 |
| 9 | Team repositories: link rule, unlink-only | 4 | Uses 1, 8 |
| 10 | Served hook data: FR-23 strip, FR-28 baseline | 3 | Independent server area |
| 11 | Client UI | 5 | Uses the routes of 4, 7, 9 |
| 12 | Hook and installer | 6 | Independent of server chunks |
| 13 | Container image | 4 | Uses 10 (no writes into public/static) |
| 14 | Docs, KB, decisions and follow-ups | 6 | After all behaviour exists |
| 15 | Tests | 5 | Last |

### Chunk 1 — DB schema and migration
Every new table, column and enum value exists, with backfills, in one additive migration.
Where: `server/drizzle/migrations/`, the Drizzle schema, `docs/knowledgebase/db_state.sql`
- [ ] One new migration adds every DB object in External surface → DB with the stated types, defaults, indexes and `COMMENT ON`; journal and lock updated.
- [ ] No existing row of any table is updated or deleted. *(The FR-5 consent backfill was dropped on 2026-12-05; migration 0102 drops its table.)*
- [ ] The migration runs clean on an empty DB and on a DB with existing teams, keys and uploads (`post-impl-check-migrations` style), and the Drizzle schema matches it.
- [ ] `db_state.sql` is regenerated through the `db-state-update` skill.

### Chunk 2 — Secure config gate, limits and security events
Public mode and every limit in the env table resolve from one module, and unsafe public configs refuse to start.
Where: `server/src/common/` (new `secure-config.ts`), `server/src/auth/config/`, new algorithm doc and rows
- [ ] `isSecureMode()` and `resolveLimit()` behave per Architecture decisions for every var in the env table: explicit value, else public value under the flag, else default, then clamp.
- [ ] Under `REQUIRE_SECURE_CONFIG=true`, startup refuses each FR-14 rule and the FR-34 "providers required in cognito-oauth" rule with one message per failed rule; without the flag, startup is unchanged.
- [ ] `docs/knowledgebase/algorithms/secure-config-gate.md`, `docs/algorithm-examples/secure-config-gate.json` and a server `*.algo.spec.ts` exist and pass; the doc is registered in the Docs table of `docs/knowledgebase/algorithms/README.md` and in the KB index; `auth-startup-config.json` is untouched.
- [ ] Every new var has a commented line in `release-template/.env.example`.
- [ ] *(dropped 2026-12-05)* The new `server/src/security-events/` module's `SecurityEventsService.record()` writes a `security_events` row and one masked log line.

### Chunk 3 — Platform guards: headers, health, logging, counters, DB timeouts
The anonymous surface cannot flood memory, logs or DB connections, and no `/api` response is cacheable.
Where: `server/src/common/` (security headers, exception filter, app logger, new `bounded-counter.ts`), `server/src/health/`, `server/src/system-info/`, `server/src/database/`, analytics query parsing
- [ ] Every `/api/*` and `/health*` response carries `Cache-Control: no-store`.
- [ ] `/health` opens no DB connection per call (cached result per Architecture decisions); ~~`/health/version` and `/static/build-info.json` answer 401 to anonymous callers and are unchanged for signed-in users~~ *(dropped 2026-12-05: both stay public)*.
- [ ] The request-rate tracker and the anonymous 401/404 counters (and, via the same class, chunk 4's failed-key throttle) use `bounded-counter` with the capacity from `RATE_TRACKER_MAX_SOURCES`, IPv6 /64 grouping and expiring windows.
- [ ] Anonymous 401/404 are logged as aggregated counts; logged URLs are truncated and escaped; files rotate at `LOG_FILE_MAX_MB`.
- [ ] *(dropped 2026-12-05)* With `DB_STATEMENT_TIMEOUT_MS` set, request-path queries are cut off and background jobs are not; the pool acquire timeout answers 503; analytics range rules apply per External surface. All off by default.
### Chunk 4 — API keys: format 2, throttle, TTL, rotate, password hashing
New keys carry two independently hashed 128-bit parts, failed guessing is throttled, and revocation reaches every worker in ≤ 60 s.
Where: `server/src/api-keys/`, `server/src/utils/password-hash.ts`, password login in `server/src/auth/`
- [ ] New keys are format 2 per Architecture decisions; format-1 keys validate unchanged; a key with only one correct part is refused; argon2 never runs unless the SHA3 part matched.
- [ ] Failed key attempts per source over `API_KEY_FAIL_LIMIT` get 429 with `Retry-After` and one aggregated log line per window; a valid key is never throttled.
- [ ] Cache entries expire after `API_KEY_CACHE_TTL_SECONDS` and re-check the row (revoked, expiry, user disabled) without a hash compare.
- [ ] `formatVersion` is returned per External surface (the rotate route was dropped on 2026-12-05).
- [ ] Passwords hash with the OWASP parameters and are rehashed on successful login; the API-key argon2 parameters are unchanged; `npm run perf` stays within 20 %.

### Chunk 5 — Ingest pipeline hardening
No ingest body is read before the key check, inflation is bounded, and bad metadata or poison rows cannot leave files or loop workers.
Where: `server/src/app.module.ts` middleware wiring, `server/src/common/body-limits.ts` / `logs-body-limit.ts`, `server/src/logs/` (gzip middleware, v2 controller, upload-queue service and scheduler, git-commit counter in `tool-stats.ts`)
- [ ] An anonymous or bad-key request to any ingest or hook-API route gets 401 without its body being inflated or parsed; session and passport middleware do not run on those routes.
- [ ] Inflation is streamed and bounded by `LOGS_MAX_BODY_MB` (inflated) and `LOGS_MAX_GZIP_RATIO` past 16 MiB, both answering 413; `br`/`zstd` get 415; the largest body of every released hook is accepted with defaults.
- [ ] A non-UUID `uploadId` gets 400; every staging read, write, list and unlink goes through the containment-checked per-user path helper; legacy flat staged files still drain.
- [ ] `type` and `sessionId` are validated per Architecture decisions with a 400 naming the field; a failed queue insert unlinks its staged file.
- [ ] A lost lease counts as an attempt, so a row that keeps losing its lease ends `failed` with a `quarantined:` error after `UPLOAD_QUEUE_MAX_ATTEMPTS` and is never claimed again.
- [ ] The git-commit counter is linear-time and length-capped, so the pathological command no longer blocks a worker.

### Chunk 6 — Cognito sign-in: signed state, provider and subject binding
An outsider cannot become a user through Cognito, and anonymous sign-in starts write nothing to the DB.
Where: `server/src/auth/cognito/`, `server/src/users/users.service.ts`, the bootstrap contact admin
- [ ] `GET /api/v1/auth/cognito` writes no `auth_sessions` row; the callback refuses a missing, expired or forged `lh_cognito_tx` before calling the token endpoint.
- [ ] With `COGNITO_ALLOWED_PROVIDERS`, a token from an unlisted provider (or a native user without `COGNITO` listed) is refused and logs `cognito_provider_refused`; `COGNITO_PROVIDER_EMAIL_DOMAINS` binds domains to providers; without the vars sign-in is unchanged.
- [ ] Accounts bind to `iss`+`sub` per Architecture decisions; a known email with a different subject is refused and logs `cognito_subject_mismatch`; the bootstrap admin binds on first sign-in.
- [ ] Non-ASCII emails are refused; the `email` fallback runs only with `COGNITO_EMAIL_FALLBACK=true` and `email_verified=true`; the callback `error` value is logged through the allow-list.

### Chunk 7 — Sessions and accounts: cookie, lifetime, disable, rename
Sessions cannot be shadowed or live forever, and an admin can cut a user off at once without deleting anything.
Where: `server/src/app.module.ts` session wiring, new `session-cookie.ts`, `server/src/auth/` (serializer, guards, controller, identify), `server/src/admin/`
- [ ] Secure requests use `__Host-loghub.sid` (`Path=/`, no `Domain`), others `connect.sid`; every read and clear uses the shared constant; an old `connect.sid` is cleared on Secure responses.
- [ ] *(dropped 2026-12-05)* With `SESSION_ABSOLUTE_LIFETIME_HOURS` set, a session older than it is rejected while in use; a pre-upgrade session is stamped on first use and not ended by the upgrade.
- [ ] Disable/enable routes behave per External surface: disabling revokes sessions, makes keys answer 401 on the next request (cache + IPC + TTL re-check), refuses Cognito sign-in, identify and password login, keeps data, and logs an event; enabling restores the keys.
- [ ] Email rename follows the FR-12 rules per Architecture decisions, revokes the target's sessions and logs `email_renamed`.
- [ ] `GET /api/v1/admin/users` returns the new fields, and `clear-identity-binding` behaves per External surface.

### Chunk 8 — Tenant isolation in team reads
A team-context read returns only data from member-owned, visible repositories, and "not yours" is indistinguishable from "does not exist".
Where: `server/src/logs/repositories.service.ts` choke points, `session-logs-access.ts`, the SQL copies in `otel/`, `budgets/`, `tool-monitoring/`, team guards, export/import job routes
- [ ] No team-context route falls back to a caller-chosen `repoId`; the repo set and session visibility follow Architecture decisions on every route listed in External surface, including hook-state, summary, recompute and team settings.
- [ ] In a transparent team, a session's logs are visible only while its owner is a current member.
- [ ] Unknown and not-yours answer the same 404 on repository, session, team and export/import-job routes, while a member with too low a role keeps 403; a non-numeric id answers 404, not 500.

### Chunk 9 — Team repositories: link rule, unlink-only
Linking needs a member's own data, and unlinking never deletes data.
Where: `server/src/teams/` (service, controller, DTOs)
- [ ] Linking a URL with no current member's data gets 409 per External surface.
- [ ] Both delete routes only unlink; no `repositories`, `logs`, `sessions`, tag, budget (beyond the team's own link budget) or part-cache data of any user is removed.
- *(dropped 2026-12-05)* The FR-5 consent routes, the `linkId` / `sharing` fields and the covered repositories in `pending-disclosures` are removed.

### Chunk 10 — Served hook data: FR-23 strip, FR-28 baseline
Teammates never receive a member's personal skill or MCP bodies, and anonymous callers cannot move the latest hook version.
Where: `server/src/logs/harness-snapshot.ts` and its readers (session logs meta, parts, export), `server/src/installer/`, `server/src/logs/hook-state.service.ts`
- [ ] For a viewer who is not the session owner, bodies of the FR-23 categories are stripped from the snapshot and system context in the session view, parts and export, including sessions uploaded by old hooks; the owner still sees them. Ingest accepts both the old full-body and the new metadata-only snapshot shape.
- [ ] The latest hook version comes only from the bundled version; the installer route writes no file and still serves the tarball for any `?v=`.
- [ ] Nothing in the server writes into the served static dir at runtime.

### Chunk 11 — Client UI
The new admin, key and team-repository flows are usable as in the wireframes.
Where: `client/src/viewer/` admin users page, API keys page, team repositories tab, build label
- [ ] Admin Users shows status and disabled filter, Disable/Enable with the four-effect confirm, the rename guards per Visual/UX notes, and a "Clear sign-in binding" action for bound users.
- [ ] My API Keys shows the old-format badge and banner (no Rotate — dropped 2026-12-05).
- [ ] Team Repositories shows Unlink only (no Remove), the unlink confirm text and the inline refused-link message (the "Shared by members" column of the wireframe was dropped with FR-5 on 2026-12-05).
- *(dropped 2026-12-05)* The FR-5 consent modal, the bell entry, My sharing and the covered-repositories list in the disclosure are removed.
- [ ] The build label ~~and every view handle 401 from `/health/version`~~ *(dropped 2026-12-05)* and every view handle 404 for not-yours without errors; visual check done per `use-playwright`.

### Chunk 12 — Hook and installer
A hostile repository cannot redirect uploads, run code or reach a shell through the hook, and old setups keep uploading.
Where: `hook/.claude/telemetry_tool/` (env/config, git context, send-logs, harness snapshot, skill catalog, claude invoke), `artisyn-hooks-installer/src/`, `npm run build:hooks-installer`, the dogfooded install under `.artisyn/marketplace/plugins/log-hub-hooks/`
- [ ] Config comes only from the installed root per Architecture decisions. ~~Tracked `serverUrl`/`apiKey` are ignored with one per-session warning; `install`/`upgrade` move a tracked `serverUrl` to `log-hub.local.json` and print it.~~ *(dropped 2026-12-05 as breaking; a fresh install writes `serverUrl` to the local file)*
- [ ] `telemetryDir` outside the installed root or UNC is rejected with a clear message; http handling (warn, `requireHttps` refusal, installer writes `requireHttps` for https) works in both hook and installer.
- [ ] Unapproved or disabled project MCP servers are never probed; probes run without a shell and with a minimal env.
- [ ] Model names failing the allow-pattern are rejected; no `spawn` uses `shell:true` with config-derived arguments.
- [ ] Personal skills, commands, workflows, rules and user-scope MCP configs are uploaded as metadata only; the installer escapes control characters in server replies.
- [ ] The hook version is bumped, `hook-api-versioning.md` is updated, the installer is rebuilt and this repo's dogfooded install is refreshed (`.claude/rules/hook.md`).

### Chunk 13 — Container image
The release image runs non-root on a read-only code tree, carries the RDS CA bundle and builds no secrets into its context.
Where: `Dockerfile`, `.dockerignore`, `release-template/` compose and env
- [ ] ~~The runtime stage runs as `node`; `/app` is root-owned and not writable by the app; the app starts with a read-only root filesystem when the data dirs are mounted.~~ *(dropped 2026-12-05 as breaking)*
- [ ] Staging, export/import, logs and part cache keep today's paths and mount points. ~~The image creates them owned by `node`, and nothing under `dist/public` is writable.~~ *(ownership part dropped 2026-12-05)*
- [ ] The RDS CA bundle is in the image at the documented path.
- [ ] `.dockerignore` excludes env files, staging/cache dirs, pgdata and `tmp/`; `adlc-lh:post-impl-check-docker-build` passes.

### Chunk 14 — Docs, KB, decisions and follow-ups
Operators, InfoSec and later tasks have everything this release decided.
Where: `user-docs/security-hardening.md`, `release-template/INSTALL.md`, `docs/knowledgebase/`, `.claude/skills/security-check/`, gitignored `docs/security-audit/`, `docs/tasks/todo/`
- [ ] `user-docs/security-hardening.md` has the "Public deployment on AWS: must-have settings" section covering every part B group with reasons, using the env table's names. It corrects the HSTS statement and the Cognito "matched by email" accepted risk, and the in-app help is regenerated (`npm run build:help`).
- [ ] `deployment-auth-mode.md` records the topology decisions (one task, local storage, how `TRUST_PROXY` is measured, with the measured value marked as filled in at deploy) and links the section (FR-27).
- [ ] The endpoint map, the authorization KB, `server-conventions.md` (argon2 parameters), `upload-queue.md`, `log-subsystem.md` and `static-asset-serving.md` describe the new behaviour; the KB index is updated for the new algorithm doc.
- [ ] The `security-check` skill lists the Cognito GET routes as an Invariant-1 exception; the release notes state the rollback limit for format-2 keys, the one-time sign-out, `COGNITO_EMAIL_FALLBACK` and the container `chown`.
- [ ] ~~Follow-up tasks F1…F6 from the decisions file exist as task folders with neutral titles and no GitHub issue, and the decisions file links them.~~ *(dropped 2026-12-05: merged into `docs/potential-security-hardening.md`, decisions file points there)*
- [ ] The gitignored InfoSec summary is updated with the decision per finding.

### Chunk 15 — Tests
Every changed behaviour is pinned by an allowed test kind, and the full set passes.
Where: `tests/scenarios/`, `server/test/contract/registry/`, `docs/algorithm-examples/`
- [ ] Contract rows exist for every new route and every changed status listed in External surface; rows that expected 403 for "not yours" expect 404.
- [ ] Scenario steps listed in Test coverage plan exist in the named scenarios and pass in their modes.
- [ ] Algorithm rows listed in Test coverage plan exist and pass.
- [ ] `hook/s-compat-01` shows the previous-release hook uploading with a format-2 key and every frozen hook still uploading.
- [ ] The full check set (`finalRun: true`) passes and `npm run perf` is within 20 %.
