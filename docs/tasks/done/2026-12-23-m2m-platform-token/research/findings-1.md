Context for the plan of `2026-12-23-m2m-platform-token`. This was read-only work: no files changed, no tests, lint or build run. Findings come from file reads and greps; the `ce` graph was not used. What I did not open is listed at the end.

Path roots:
- `R` = `<repo>`
- `S` = `R/server/src`
- `KB` = `R/docs/knowledgebase`

# Requirements summary

A machine credential for the installation, not tied to a user.
- **Token:** two-part. Only its hash(es) reach the server, in `M2M_TOKEN_HASHES` (comma-separated, distinct ids, `$`-safe encoding).
- **API:** the token opens `/api/m2m/v1` through the header `X-LogHub-M2M-Token`. An external platform's server can then provision users, hook API keys, teams, members, repositories and all their settings. It gets no session data and no permanent deletion of accounts or data.
- **Refusal order:** 404 when unconfigured → 401/429 → 403 `m2m_disabled`.
- **Behaviour:** creates are idempotent (409 + stable code + the existing object's id/attributes). A change and its log record share one transaction.
- **Admin M2M tab:** token ids, action list, persistent on/off switch, paged log with 365-day retention.
- **Also in scope:** an `m2m/` CLI generator and doc shipped in the release kit, and an installer that never prompts without a TTY.
- **Size:** the contract tables hold exactly **55 M2M routes**. 27 are in the main table and 28 are settings: repo settings 4, tool monitoring 4, budgets 8, secret patterns 8, secret files 3, visibility 1. The admin-page routes come on top.
- **Open questions:** `open_questions_ru.md` has only OQ-8, already folded into FR-15. The requirements say Open Questions: None.

# Wireframes

`R/docs/tasks/done/2026-12-23-m2m-platform-token/wireframes/m2m-admin-page.svg` and `m2m-admin-page-off.svg`. I extracted all their text but did not render them, so layout and spacing are unchecked.
- **Tab:** **M2M** is last in Admin Panel, after Model Pricing. It shows only when a token is configured. Page and log stay available when switched off.
- **"M2M API" card with switch:**
  - On: "An external platform can configure this installation with the token."
  - Off: "Every M2M call is refused as "disabled by the admin" and logged."
- **TOKEN:** `id 7f3a91c2` (8 hex characters, unlike the 6-character base36 API-key slug). "Configured on the server. The token itself is never stored or shown."
- **WHAT THE TOKEN CAN DO:** rows Teams, Users, API keys, Members, Settings, Repositories, Status, each with a short action list.
- **Log:** "Newest first · Older ›". Columns: Time (`2026.12.23 14:31:09`), IP, Token id, Action, Target, Result.
  - Results: `OK`, `Failed · 409`.
  - Combined rows: `Token check | — | Wrong token · 14 calls` (token id —) and `— | — | M2M disabled · 3 calls` (token id shown).
  - Switch row: `Switch M2M off | by admin@example.com | OK` (token id —).
  - Targets: `dev@example.com → Payments`, `dev@example.com · key "laptop"`, `Payments · owner lead@example.com`, `Payments → transparent`.

# Knowledgebase

- `KB/server-endpoint-map.md`: guard legend, error body, 404 for inactive or not-yours, no GET mutates, `Cache-Control: no-store`. The global `ValidationPipe({whitelist:true})` silently strips unknown fields. Update it for the new controllers.
- `KB/authorization-and-authentificaiton.md`: modes, SMTP rules, disable/rename rules, team access modes and disclosure, key format 2, failed-key throttle, `TRUST_PROXY`. The admin role gives no session data.
- `KB/user-account-flows.md`: links (`set` 24 h, `reset` 1 h, 60 s cooldown), admin create. A forced invite leaves disclosure unstamped.
- `KB/repo-identity.md`: `normalizeRepoUrl`, `isRawLocalPath`, `isLocalRepoIdentity`. Repositories are unique on (user_id, repo_url). Ingest upserts, so a pre-created row is reused (FR-20).
- `KB/twins-and-cross-cutting-rules.md`: a new env var gets a commented line in `R/release-template/.env.example`. The token format shared by CLI and server must be registered as a twin. Also holds the background-job rules.
- `KB/db-schema-code.md`, plus skills `migrations-data-integrity` and `db-state-update`:
  - Hand-write the SQL with `COMMENT ON` and add the `meta/_journal.json` entry; never run `drizzle-kit generate`.
  - Then `npm run migrations:lock`, `npm run migrate`, `npm run db:state`.
  - Startup DB steps go inside `initializeDatabase()`.
- `KB/algorithms/release-assets.md`: pins `KIT_LAYOUT` (5 files) and `SHA256SUMS`. Any other template "is never shipped", so shipping `m2m/` changes this doc, its rows file and `scripts/__tests__/release-assets.algo.test.js`.
- `KB/test/scenarios.md`: `@serial` is for admin, instance or global writes. Such tests run on their own 1-worker stand and restore state in `finally`. A scenario whose behaviour does not depend on auth mode runs in mode A only.
- `R/server/test/contract/README.md`: the oracle is hand-written SQL with no `src` imports. World data comes only from `fixtures/world-v1.sql.ts` (ids < 1000).
- Test policy (CLAUDE.md): algorithm rows, contract registry rows and scenario steps only.

# Existing patterns

**Token and auth**
- `S/api-keys/api-key.util.ts`: `generateApiKey` (`<6>-<26>-<26>` base36, 134.4 bits per part), `parseApiKey`, `hashPartB`/`partBMatches` (salted SHA3-256, constant time), `issueApiKey`.
- `S/utils/password-hash.ts` `hashApiKeyPart`: argon2id, m=19 KiB, t=2, p=1.
- `S/api-keys/api-key-fail-throttle.ts` `ApiKeyFailThrottle`: per worker, 10-minute window, limit hard-wired to `API_KEY_FAIL_LIMIT`; a valid key is never throttled.
- `S/common/bounded-counter.ts`: `BoundedCounter`, `requestSourceKey` (IPv6 /64). `S/auth/client-ip.ts`: `clientIp`.
- `S/api-keys/api-key-precheck.middleware.ts`: authenticates before body parsing. Registered in `S/app.module.ts`, where session, passport, identify-hint and bearer middleware are excluded for key-only routes.
- `S/app.module.ts`: `enforceSecureConfig(); validateAuthStartupConfig();` run only when `NODE_ENV !== 'test'`. This is the place for `M2M_TOKEN_HASHES` validation.
- `S/auth/guards/auth-mode.guard.ts`: precedent for 404 before credentials when a feature is off.
- `S/common/http-exception.filter.ts` (read):
  - Copies only `message`, `error`, `code`, `field`, `conflicts`, `results`, `retryAfterSeconds`; any other body field is dropped.
  - Anonymous 401/404 are already aggregated in the server log. `aggregatedLog: true` suppresses the per-request line for other 4xx.

**Users**
- `S/users/users.service.ts`: `create(email, hash, role, tx)` is the only user method I saw taking a tx. `findOrCreateAutoProvisioned` makes the first user admin except in cognito. `AuthService.signup` does the same through `countAll() === 0`. This is why `no_admin_yet` is needed.
- `S/auth/auth.service.ts`: `signup` answers 409 for any existing email, so a provisioned person cannot sign up and needs a password link.
- `S/auth/local.strategy.ts`: `password-confirm` and `strict-managed` refuse login while `email_confirmed_at` is null. `S/auth/session.serializer.ts` drops sessions of disabled accounts.
- `S/admin/admin.service.ts`: `createProvisionedUser` (strict-managed only, always emails), `sendPasswordLink`, `renameUserEmail`, `disableUser` (locks active admins `FOR UPDATE`, 409 on the last active admin), `enableUser`. All need a human `callerId`.
- `S/admin/admin.controller.ts`: the role-change rule lives here, answers 400, and uses `countAdmins()`, which includes disabled admins and takes no lock. Not enough for FR-11 "last active admin".
- `AuthService.adminGenerateResetLink` (1 h, request-origin URL), `password-reset-tokens.service.ts` `issueWithCooldown`, `S/auth/password-link-url.ts` `buildResetUrl` (null when `PUBLIC_BASE_URL` is unset in production), `S/auth/password-link-ttl.ts`.
- `S/auth/email-send-rate-limit.service.ts`: one-upsert window counter shared by workers (`email_send_counters`). Its `consume()` is a no-op outside `strict-managed`.
- `S/api-keys/api-keys.service.ts`: `create(userId, name, expiresAt, kind='hook')`, `listByUser` (both kinds), `delete`. No rotate. Cache invalidation: `S/cluster/api-key-cache-ipc.ts`.

**Teams, repositories, settings**
- `S/teams/teams.service.ts`:
  - `createTeam(ownerId, name)` has no accessMode argument.
  - `updateMember`/`removeMember` need a callerId.
  - `addTeamRepository(..., {importPath:true})` skips the member-data 409.
  - Also `updateTeam`, `deleteTeam`, `transferOwnership`, `unlinkTeamRepository(teamId, team_repositories.id)`.
  - After changes: `SecretScanService.invalidateTeam/TeamMember/TeamRepo` and `TeamRepoRecomputeService.enqueue`.
- `S/logs/repositories.service.ts`: `resolveOrCreatePersonalRepo(userId, repoUrl)` (FR-20), `getRepoSettings`, `saveUserConfig`, `saveTeamConfig`, `validateConfig`.
- `S/logs/team-repo-config.ts`: find/upsert/delete by (db, teamId, repoUrl); works with no `repositories` row.
- `S/logs/tool-monitoring/tool-monitor-config.service.ts`: `parseToolMonitorConfigBody`, `saveLevelConfig(user, repoId, teamId, body)`, `buildConfigView`.
- `S/logs/budgets/budgets.service.ts` + `budget-scope.ts`: CRUD takes a `ScopeAccess` (`repo` | `team-repo` | `team`), so a scope can be built without a user. It still needs an `AuthUser` actor, although the actor columns are nullable. The event is written in the same tx.
- `S/secrets/`: `SecretTeamService`, `SecretRepoPatternsService`, `SecretAuditService` (`getSecretFiles`/`putSecretFiles`/`deleteSecretFiles`/`putVisibility`). For user-repo routes pass the repo owner as the acting user.

**Log and retention**
- `budget_events` is the closest audit-log precedent: bigserial id, email snapshot, FK `SET NULL`, paging by `before` → `{items, nextBefore}` with limit+1.
- `S/sessions/session-retention.service.ts`: retention job template (SchedulerRegistry tick, overlap guard, in-flight await on shutdown).
- `S/common/security-event-log.ts` `logSecurityEvent`: nullable actor, masked emails.
- Latest migration is `R/server/drizzle/migrations/0115_api_keys_kind.sql`, so the next is 0116. Header style: purpose, lock profile (`SET LOCAL lock_timeout='5s'`), compatibility, rollback.

**Client** (skill `ui-components` applies)
- `R/client/src/viewer/tab-ids.ts`: `ADMIN_TABS` + registry, order checked by `assertRegistryMatchesArrays`. `visibleTabs('admin', {isAdmin})` needs one more fact, "M2M configured".
- `R/client/src/viewer/pages/admin/AdminPage.tsx`. In `tabs/`: `SecretScanCard.tsx` (react-query pattern) and `system-card.tsx`. Also `ui/switch.tsx`, `ui/confirm-dialog.tsx`, `ui/table.tsx`, `components/PageState`, `components/DateTime`. Fetchers are in `viewer/api.ts`, types in `R/client/src/models/admin.ts`.

**Installer and release**
- `R/artisyn-hooks-installer/src/install.ts` ~1139: the "`.claude/` directory not found. Create it now?" prompt is the only one with no `process.stdin.isTTY` guard. The connection-check, "continue?", otel-traces and otel-existing prompts are guarded; traces default to yes and an existing collector to `keep`.
- Without a TTY the server connection check and post-install verification are also skipped.
- Flags: `--server-url`, `--api-key`, `--otel-existing`, `--otel-traces`, `--otel-port`, `--allow-downgrade`. The installer warns when a key is passed on the command line.
- Afterwards run `npm run build:hooks-installer` and `npm run refresh:dogfooded-hook`, and update `R/hook/INSTALL_HOOK.md`.
- `R/scripts/release-kit.js` `KIT_LAYOUT`: flat, no folder support. `R/hook/scripts/build.js` is the esbuild bundling precedent. No `m2m/` folder exists.
- `R/release-template/docker-compose.yml` uses `env_file: .env`, so `M2M_TOKEN_HASHES` reaches the app with no compose edit.

**Tests**
- `R/server/test/contract/registry/`: f01–f27 exist, next is `f28`.
  - `routes.contract-spec.ts` fails for any route without a row.
  - There is no M2M actor, but rows support `headers`. `setup/global-setup.ts` must set the env hash.
  - Write rows assert that all unwatched tables are unchanged, so every M2M write row must account for the log table.
- `R/tests/scenarios/modes.ts` `standEnv`: a none, b password-confirm, c password without SMTP, d strict-managed, e cognito; **no azure stand**. d and e restart once.
- Related scenarios: `auth/s-adm-01/02`, `s-key-01`, `s-team-01..04`, `s-auth-07` (mode matrix), `s-auth-10/11`, `installer/s-inst-01`, `platform/s-plat-01`. `tours/screen-registry.ts` lists every admin tab. My view: a new M2M scenario file is justified as a genuinely new feature.

# Open gaps

**Conflicts with current code**
1. **One transaction for change + log.** Services use the injected `this.db` and open their own transactions; I found no ambient-tx mechanism. Choose tx parameters or a tx-aware handle. Cache invalidation, session deletion, scan notify, recompute kick and email must run after commit. `AuthSessionsService` swallows errors, which inside a tx would leave it aborted.
2. **Synchronous recompute.** `saveTeamConfig`/`saveUserConfig` recompute stats inline and read transcripts, which is long inside a tx. A queue exists only for team links (`team_repo_recompute_queue`).
3. **Key rotation.** Do not update the hash in place. Cached keys are re-checked by row id, never by hash, so another server task could accept the old key indefinitely. Replacing the row makes it fail within `API_KEY_CACHE_TTL_SECONDS` (default 60). The key id then changes, so state that in the contract.
4. **`vscode` key request (AC-6).** Whitelisting would silently strip `kind` and issue a hook key, so an explicit refusal is needed. `(user_id, name)` is unique across kinds: define the 409 when a `vscode` key holds the name, without exposing that key.
5. **409 bodies.** The exception filter would drop the existing object's id/attributes; extend it additively. Validation errors also need a stable code.
6. **No-op updates (FR-12).** `updateTeam` answers 409 for `transparent` on an already transparent team with members. Compare first; the check is not race-safe either. `deleteTeam`/`transferOwnership` do not 404 an unknown team.
7. **Direct add member.** No service method exists. `addMemberIfRealUser` skips password-less users, and invitations need a non-null `inviter_id`. Decide what happens to that user's pending invitation: accepting it later would hit the `team_members` primary key.
8. **Acknowledgement mismatch** is 400 in the UI service; FR-15 wants 409.
9. **Team-repo settings with no `repositories` row.** `getRepoSettings`, `saveTeamConfig`, `saveLevelConfig` and `buildConfigView` need a `repositories.id` and a user. M2M addresses `team_repositories.id`, possibly before any upload. Needs (teamId, repoUrl) variants.
10. **Session data leaking through "same bodies".** Affected: `getSecretFiles` (`fromSession`: title from the first prompt, branch, time), the tool-monitor view (wrapper statuses), `getTeamRepositories` (`sessionCount`), `AdminService.getUsers` (`lastActivity`, unpaged). M2M needs its own projections and paged queries.
11. **Local path → 400.** `addTeamRepository` without an acting user pushes a raw path through `normalizeRepoUrl` and mangles it. Reject `isRawLocalPath`/`isLocalRepoIdentity` first. `normalizeRepoUrl` returns unparseable input verbatim, so URL validity needs its own rule.
12. **Unique-violation helpers.** Those in `admin.service.ts` and `users.service.ts` test only `err.code`. Use the `teams.service.ts`/`budgets.service.ts` style, which also walks `cause` (Drizzle wraps errors).

**Decisions to make**

13. **Team-repository budgets.** The UI has a `team-repo` scope, but the contract tables list only team and user-repo budgets, while FR-9 also says "every setting". `secret-patterns/test` is also absent from the contract. May need the owner.
14. **Email confirmation in `password-confirm`.** Only an emailed link may confirm the mailbox, but the token row holds only `purpose` (`set`/`reset`), nothing to tell emailed links from handed-over ones.
15. **Password link.** Decide the base URL (the platform's request origin may be internal; `PUBLIC_BASE_URL` may be unset), 1 h or 24 h, `set` wording and allowed modes. Decide the email limit too: the current limiter does nothing outside `strict-managed` and is keyed by admin id or IP.
16. **Actor-less changes.** Define the null/M2M representation for `callerId`, `disabled_by`, `created_by`, `updated_by` and security events, and what the UI shows.
17. **Combined log rows** across workers: unique key such as IP + reason + window, upsert, hard cap on tracked sources. Body-parser 400s happen before guards. Also decide the cost and caching of the argon2 check.
18. **Switch storage.** No general server-settings table exists; `server_secrets` holds only secrets. The sibling PAT task plans a **general server-settings store explicitly because M2M needs one too**, so decide which task creates it and its shape. Read it from the DB on every call. Decide how the client learns that M2M is configured.
19. **Generator vs offline.** An `npm install` step for argon2 breaks the offline kit. Bundle it (esbuild + WASM argon2) or use no dependencies. Fix the token id format (wireframe: 8 hex) and a `$`-safe encoding such as base64url.
20. **Scenario design.** The switch and first-admin steps are stand-global, so they need `@serial` or their own stand. Unset or malformed variable and rotation cases need their own server start. Azure mode has no stand.

**Overlap with the sibling task**

21. `R/docs/tasks/done/2026-12-22-pat-api-access-skill` (GH-268) also adds an admin page/tab, a migration (0116 collision), the settings store above and a served OpenAPI document. Its uncommitted `impl-plan.md` and `research/` appeared in the working tree; I read only part of its `requirements.md`, so **check its plan before fixing the migration number and settings table**. The OpenAPI PoC is `R/docs/pocs/2026-12-23-1341-openapi-from-ts-types/`. Decide whether M2M gets OpenAPI too.

# Not opened

- `KB/`: `release-pipeline.md`, `hook-installation.md`, `client-routing-and-layout.md`, `ui-principles.md`, `test/index.md`, `technical-design-principles.md`, `server-conventions.md`, `system-info-and-cluster.md`, `user-docs-and-site.md`.
- The PAT task's plan and research, and the PoC code.
- `KB/algorithms/release-assets.md` beyond its first 64 lines.