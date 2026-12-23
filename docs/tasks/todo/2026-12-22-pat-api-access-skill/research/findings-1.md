---
type: "Research"
title: "PAT codebase research findings"
---

All paths are relative to the repository root. Nothing was written. The `ce` index was not refreshed (that writes files) and I did not query it. Findings come from grep and direct reading.

## Requirements summary
Users create read-only personal access tokens (prefix `lhp_`, `Authorization: Bearer`, hashed, shown once) in a new "Access Tokens" tab.
- **Access:** a PAT acts as its owner on an explicit allowlist of existing GET routes. Writes, excluded routes, `/admin/*` and hook routes refuse it: 403 `pat_read_only` / `pat_route_not_allowed`, 401 for a dead token, 429 when throttled.
- **Admin control:** server-wide switch (off by default; env `PAT_ENABLED=false` forces off), max lifetime (365 days default; env cap `PAT_MAX_LIFETIME_DAYS`, retroactive), per-user "PATs allowed" switch (off by default), an all-tokens list with revoke, and an hourly usage chart.
- **Operations:** the retention job purges usage buckets and dead tokens. Every PAT request is logged. A per-worker concurrency guard applies (`PAT_MAX_CONCURRENT_REQUESTS`, 1000).
- **API docs:** the server itself serves a well-described, versioned OpenAPI reference offline.
- **Skill:** the hook plugin ships a skill that connects an agent through a PAT without ever seeing its value.

`open_questions_ru.md` has 10 answered questions, already reflected in the requirements. Q2 (exact GET list) was handed back to us; see Open gaps 1. Q9: MCP (GH-233) is out of scope.

## Wireframes (`wireframes/*.svg`, read through their text labels, not rendered)
- **`user-access-tokens`**: third tab "Access Tokens" after Install / API Keys on the API Keys page.
  - Link "API reference (v1)"; reveal banner "Save this token — it won't be shown again."
  - Create form: name, expiry, "Maximum lifetime: 90 days".
  - Table: NAME, CREATED, EXPIRES, LAST USED, STATUS, plus a trash icon with confirmation.
- **`user-access-tokens-disabled`**: state A (off for the server) and state B (not enabled for this user) have different texts. The create form is hidden. Tokens still show `active` with "Rejected while access tokens are off".
- **`admin-access-tokens`**: new admin tab "Access Tokens", last after Model Pricing, with sub-tabs Tokens / Usage.
  - Switch; max lifetime field (empty = no maximum); user and status filters.
  - Table with Revoke, and an extra badge "user not allowed" beside `active`.
- **`admin-access-tokens-off`**: the default-off state, and the switch locked when forced off by env.
- **`admin-users-pat-allowed`**: new "PATs allowed" switch column in the Users tab.
- **`admin-access-tokens-usage`**: user / token / period selects ("Last 24 hours"), REQUESTS and REFUSED totals, one "requests per hour" chart.

## Knowledgebase (`docs/knowledgebase/`)
- **`authorization-and-authentificaiton.md`** (API keys, VS Code token, Account deletion, admin role): format-2 key scheme, throttle, cache/revocation, Bearer rules. The admin role gives no session-data access.
- **`server-endpoint-map.md`**: guard legend, access rules, error body, "no GET mutates state", controller index. Update it for new controllers and guards. 401 makes the web client log out. `/api/*` always answers `no-store`.
- **`data-retention.md`**: the retention job and its env reading. Document the new steps here.
- **`db-schema-code.md`**, plus skills `migrations-data-integrity` and `db-state-update`:
  - Hand-written guarded SQL with `COMMENT ON`, a journal entry, `npm run migrations:lock`, then `npm run db:state`. The latest migration is `0115`.
  - No triggers, no `CONCURRENTLY`; migrations are immutable.
- **`twins-and-cross-cutting-rules.md`**: a new env var gets a commented line in `release-template/.env.example` (compose uses `env_file`, so no edit there). New lazy pages join an existing lazy group. Also document vars in `server/.env.example` and `user-docs/security-hardening.md` / `server-configuration.md`.
- **`algorithms/secure-config-gate.md`** + `docs/algorithm-examples/secure-config-gate.json`: table for `LIMITS` in `secure-config.ts`; relevant if the new limits go there.
- **`system-info-and-cluster.md`**: cluster workers and IPC.
- **`log-subsystem.md`**: `safeLogText`, aggregated anonymous 401/404 lines.
- **`vscode-extension-api-contract.md`** (skill `vscode-api-compat`): the Bearer path and `/health/version` are contract surfaces; run `node scripts/check-vscode-api.js`.
- **`hook-system-overview.md`, `hook-installation.md`, `.claude/rules/hook.md`**: version bump in `version.json`, `INSTALL_HOOK.md` sync, `build:hooks-installer`, `refresh:dogfooded-hook`.
- **`user-docs-and-site.md`**: a help page is `user-docs/<slug>.md` plus a `nav.json` entry with a unique 50–160 character description. Never edit `client/public/help/`.
- **`ui-principles.md`, `client-routing-and-layout.md`**, skill `ui-components`: light-only, status colours, at most 10 lazy chunks.
- **`technical-design-principles.md`**: upgrade forward, merge only what Log Hub owns, fail open.
- **`test/index.md`, `test/scenarios.md`, `server/test/contract/README.md`**: only three test kinds.
- **Sibling task `docs/tasks/todo/2026-12-23-m2m-platform-token/requirements.md`**: needs the same persistent admin-settings store (its FR-19 switch). It uses header `X-LogHub-M2M-Token`, so there is no Bearer clash.

## Existing patterns

**Token and auth (server)**
- `server/src/api-keys/api-key.util.ts` (`issueApiKey`, `parseApiKey`, `partBMatches`): `<slug6>-<26>-<26>`; constant-time SHA3-256 of partB first, argon2id of partA only on a match. Reusable behind the `lhp_` prefix.
- `api-keys/api-key-cache.ts` (`ApiKeyCache`): LRU of 256 keyed by SHA-256, with `isStale` TTL. `ApiKeysService.validateKey` / `recheckCachedKey` re-checks the row and `users.disabledAt` without hashing.
- `api-keys/api-key-fail-throttle.ts` (`ApiKeyFailThrottle.recordFailure`) + `requestSourceKey` in `common/bounded-counter.ts`, then `TooManyRequestsException(sec, { aggregatedLog: true })`. The filter sets `Retry-After`.
- `vscode-auth/vscode-bearer.middleware.ts` (`bearerToken`, `VscodeBearerMiddleware`): the model for a per-request `req.logIn(user, { session: false })`. Points for the PAT:
  - It matches any Bearer of 6–512 characters. An `lhp_` token must be handled before it or skipped by it, or each one counts as a failed key.
  - It only records failures and never answers 429, which AC-13 needs.
  - It returns early when a cookie already authenticated the request, so cookie + PAT precedence needs a decision; otherwise the PAT restrictions could be bypassed.
- `auth/guards/auto-identify.guard.ts`: any Bearer already disables the `AUTH_MODE=none` fallback on `/auth/me`.
- `app.module.ts` `configure()`: order is headers → gzip → API-key precheck (hook routes) → session/passport → identify hint → VS Code Bearer → parsers. Session and Bearer middleware are excluded from `LOG_INGEST_ROUTES` / `HOOK_API_ROUTES`. Those routes accept only `X-API-Key`, so a PAT there already gets 401.
- `common/http-exception.filter.ts`: stable machine codes go in `error` (or `code`); this fits `pat_read_only`.

**Cross-worker invalidation, limits, settings**
- `cluster/api-key-cache-ipc.ts` + `cluster-messages.ts` + `cluster-primary.ts` (`broadcastApiKeyInvalidation`): the worker → primary → all workers pattern. The primary forwards only validated message types, so PAT revoke, settings and per-user changes need a new type or an extension. Other instances follow through the cache TTL.
- `invalidateApiKeyCache({ userId })` callers that PATs must join: `admin/admin.service.ts:843`, `users/account-deletion.service.ts:259`.
- `common/secure-config.ts` (`LIMITS`, `resolveLimit`, `limitWarnings`): home for an env limit such as `PAT_MAX_CONCURRENT_REQUESTS`. `common/env-int.ts` has the plain parsers. `resolveLimit` always has a default, so it does not suit `PAT_MAX_LIFETIME_DAYS` (unset by default).
- `system-info/request-metrics.middleware.ts`: in-flight counter released once on `finish` / `close`; copy it for the concurrency guard, usage count and log line.
- DB singletons: `log_hub_release_check` (one row) and `server_secrets` (name/value, secrets only).

**Retention and flushing**
- `sessions/session-retention.service.ts` `tick()`: the whole body is one try/catch, so new steps need their own try to stay independent of the session purge. It runs in every worker, so deletes must be idempotent. Days come from `getRetentionDays()`.
- Shutdown pattern: `SchedulerRegistry` interval + `onModuleDestroy` awaiting `inFlightTick` before the DB pool closes. Reuse it for the once-a-minute usage flush, with an additive upsert because several workers write the same bucket.

**Admin and user API**
- Admin controllers use `@UseGuards(SessionAuthGuard, AdminGuard)`. `admin/admin-panel.controller.ts` + `AdminService.getUsers` (`UserRow`) is where `patAllowed` would be added.
- `AdminController` sits at `/api/v1/users`, outside `/admin/*`, but has only write routes.
- `api-keys/api-keys.controller.ts` + `dto/`: model for user CRUD. `api_keys` has a full unique `(user_id, name)`; PATs need a partial unique index over non-revoked rows (raw SQL in the migration).

**Capability**
- `health/health.controller.ts`: `SERVER_CAPABILITIES` is a static, additive list. The exact keys and list are asserted in `tests/scenarios/platform/s-plat-01.spec.ts` step 2 and contract row `F01-health-version`; both must change.

**Client**
- `client/src/viewer/tab-ids.ts`: `ADMIN_TABS`, `API_KEYS_TABS` and `TAB_REGISTRY` must agree (checked at load). The registry also feeds All views.
- `pages/api-keys/ApiKeysPage.tsx`, `ApiKeyBanners.tsx` (`ApiKeyRevealBanner`): form, table and reveal-once pattern.
- `pages/admin/AdminPage.tsx`, `AdminDataTable.tsx`, `tabs/AdminUsersTab.tsx`, `ui/switch.tsx`, `ui/confirm-dialog.tsx`.
- Charts: Recharts through `components/ChartResponsiveContainer.tsx` (e.g. `pages/repository/otel/OtelCostChart.tsx`); d3 in `tabs/DataRetentionChart.tsx`.

**Hook plugin**
- `scripts/build-hooks-installer.js` `packMarketplaceTarball()`: the plugin tree is an explicit list of entries, with no `skills/` today. Add `skills/<name>/SKILL.md` there.
  - Tar names must be under 100 bytes. The fixed part is 59 bytes, so the skill folder name is at most 40.
- `refresh-dogfooded-hook.js` writes every plugin file, but it and the installer's `removeStalePluginScripts` remove stale files only under `scripts/`.
- `artisyn-hooks-installer/src/install.ts` `ensureConfigIgnored`: `git check-ignore`, then `ls-files`, then append to `.artisyn/config/.gitignore`, chmod 0600. This is the logic the skill needs for the PAT file.
  - Uninstall deletes the whole `.artisyn/config/`.
- `hook/.claude/telemetry_tool/user-state-bootstrap.js` (`denyRuleStrings`, `mergeDenyReadRules`): `Read(...)` deny rules for the key files; the natural extension point for the PAT file. By its KB article, it does not stop a script that reads the file.
- Config: `serverUrl` comes from `.artisyn/config/log-hub.json`, overridden by `log-hub.local.json`. The local file also holds `apiKey` and is Read-denied, so the skill needs a safe way to get the URL.

**Tests to extend**
- Contracts: new rows in `server/test/contract/registry/` (`f04-api-keys.ts` is closest; admin rows near `f06-admin-users.ts`). `routes.contract-spec.ts` lists all live routes from Nest metadata and the Express stack; its technique can also check allowlist = OpenAPI.
- Scenarios:
  - `auth/s-key-01` (key life), `auth/s-adm-01` (admin tabs; has a `TAB_LABELS` map), `auth/s-adm-02` (users)
  - `sessions/s-slife-08` (retention), `auth/s-auth-09` (account deletion), `vscode/s-vsc-01` (Bearer regression)
  - `installer/s-inst-01`, `s-inst-02`, `s-inst-04` (exact installed files, secrets, uninstall)
  - `tours/screen-registry.ts` needs a row for each new tab.

## Open gaps
1. **GET allowlist (the requirements' open question).** I listed every `@Get` in the code: 120 routes, 86 of them covered by the proposed set: repositories 66, teams 13, sessions 2, otel/live 2, model-pricing 1, ai-tool-versions 1, auth/me 1.
   - The question does not mention `/api/v1/budget-notices`, `/api/v1/invitations`, `/api/v1/ping`. Decide explicitly.
   - `/api/v1/model-pricing`, `/health*`, `/api/v1/auth/config` and the installer download are public. Decide what a PAT sent there does.
   - Exports: the job is started by POST, so a PAT can only check or download an export its owner already started in the UI.
   - I did not check all 86 response bodies for credentials. Look at `:repoId/hook-state`, `:repoId/tool-monitoring/config` and `teams/:teamId/invitations` first.
   - Express also serves HEAD on GET routes; define its behaviour.
2. **Enforcement point.** No global guard or route-metadata allowlist exists. Choose between a middleware path list and a global guard with a per-handler marker (default deny). The guard form can also drive the OpenAPI check.
3. **OpenAPI.** I found no swagger/OpenAPI dependency in `server/`. Most of the responses I read are TypeScript interfaces, which `@nestjs/swagger` cannot reflect. Production is bundled with `ncc`, so the Nest CLI plugin would not run there. Choose hand-written, build-time generated or decorators.
   - The viewer must work offline under the CSP `script-src 'self' 'wasm-unsafe-eval'` (no inline scripts). A bundled third-party viewer must be listed in `user-docs/third-party-components.md`; the hook rule asks for an owner decision on new shipped dependencies.
   - Also open: its URL, and whether it is public. The skill needs it before a PAT exists.
4. **Help link.** `client/src/viewer/help/help-links.ts` recognises only http(s)/mailto, `#anchor` and `<slug>.md`. A link to a server-relative API reference is treated as unknown.
5. **PAT page deep link.** API Keys tabs have no URL parameter (only router `location.state`), so the skill cannot link to the tab. Admin tabs already have `?tab=`.
6. **Server-settings store.** No general table exists. Design it to be shared with the M2M task, including per-worker caching and invalidation.
7. **Dynamic capability.** "Supported" can be a static capability, but "switched on" is runtime state on a public, cheap route. Decide on a separate field and a cached read.
8. **Request log line.** I found no per-request access log to extend; FR-11 needs a new one.
9. **First plugin skill.** No precedent in the hook plugin. Decide its name, the access-script language (users' machines), stale-file cleanup for `skills/`, the PAT file location (uninstall wipes `.artisyn/config/`), and how AC-7 is tested, since it needs an agent's behaviour.
10. **API version and compatibility rule.** No KB article covers a public API; `hook-api-versioning.md` covers only hook routes. Decide where the rule lives and how the version is exposed.

