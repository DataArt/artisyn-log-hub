---
type: "Note"
title: "Cognito SSO — planning research findings (pass 1)"
description: "Verbatim research-subagent report used for the implementation plan: KB articles, existing auth patterns, open gaps."
tags: ["research", "cognito", "auth"]
generated:
  by: "claude-opus-5-5"
  at: "2026-12-03T12:00:00Z"
---

**Requirements summary**
Add a sixth `AUTH_MODE`, `cognito-oauth`. It signs users in with the OIDC authorization-code flow against any AWS Cognito user pool, as a confidential client with PKCE S256, `state` and `nonce`. The first target is the Artisyn Portal pools, which are federated to DataArt Entra ID.

- **Routes:** `GET /api/v1/auth/cognito` starts the flow and `GET /api/v1/auth/cognito/callback` handles the return. Both are gated with `@AllowedAuthModes`.
- **ID token checks:** verified with `jose` against the pool JWKS. RS256 only, `iss`, `aud`, `token_use=id`, `exp` with 60 s skew, and `nonce`. Discovery and JWKS are fetched lazily, cached, and refetched on an unknown `kid`. Startup never calls Cognito.
- **Identity:** the email comes from `COGNITO_EMAIL_CLAIM` (default `custom:user.mail`), falling back to `email`. It is lower-cased and matched case-insensitively. `ALLOWED_EMAIL_DOMAINS` is checked before auto-provisioning, for new and existing users alike. New accounts always get role `user`, and granted invitations are accepted. `cognito:username` is never used.
- **First admin:** comes only from `ADMIN_CONTACT_EMAIL`, which is required and must be inside the domain list when one is set. It is bootstrapped under the migration lock the way strict-managed does it, but with no email and no SMTP.
- **Logout:** the existing `POST logout` returns 204, then the client navigates to `<COGNITO_DOMAIN>/logout?client_id&logout_uri`.
- **Config endpoint:** `GET /auth/config` returns `{mode, cognito:{signInUrl, logoutUrl, providerLabel}}` and never the secret.
- **Errors:** callback failures redirect to `/#/login?oauthError=<coarse code>`; detail goes only to the server log.
- **Startup:** fail-fast validation of the `COGNITO_*` variables (https, or http only for localhost / 127.0.0.1).
- **Docs:** release kit, `.env.example` files, user docs and in-app help, KB.
- **Tests:** an offline Node mock OIDC provider under `tests/scenarios/helpers/`, a new stand mode `e` and a `scenarios-e` check.
- The PoC (AC8) is already done.

**Wireframes**
None referenced.

**Knowledgebase**
- `docs/knowledgebase/authorization-and-authentificaiton.md`
  - Sessions use express-session with `connect-pg-simple` (`auth_sessions`). They are the same in every mode; only how a session gets established varies.
  - Startup validation runs from `app.module.ts` and is skipped under `NODE_ENV=test`.
  - Mode-specific routes use `@AllowedAuthModes` + `AuthModeGuard`, which answers 404 (not 403) in other modes.
  - `users.email` is the identity key in every mode; `password_hash` is NULL for SSO accounts.
  - `assertEmailDomainAllowed` currently applies only to Mode 3 and strict-managed.
  - Strict-managed bootstrap semantics: an existing admin is left alone; a non-admin is promoted and loses its sessions and API keys; no account means a password-less admin is inserted.
  - Mode 4 callback convention: coarse `oauthError` codes. `tenant` gets its own message on the login page.
  - The Mode 4 section and the mode table need a Cognito counterpart. The file says "five modes" in many places.
- `docs/knowledgebase/deployment-auth-mode.md`
  - Pattern for how env vars reach the container.
  - The release kit's `app` service has `env_file: .env`, so a new variable needs only a commented line in `release-template/.env.example`.
  - Never add an `environment:` entry without a default. Compose turns an unset `${VAR:-}` into an empty string, which is exactly the `AZURE_SCOPES` trap; `COGNITO_SCOPES` would hit the same one.
  - Never "fix" SSO by switching mode.
  - `GET /auth/config` is how you verify the live mode.
  - The gitignored `docs/login-sso-data/` holds per-developer secret values.
- `docs/knowledgebase/algorithms/auth-startup-config.md` + `docs/algorithm-examples/auth-startup-config.json`
  - There are 117 rows today (AS-01..AS-117), so new rows start at AS-118.
  - Validation is ordered and the first failure wins. Error messages are exact substrings checked by the rows.
  - AS-04 holds the full unknown-mode message listing every mode, so it must change when `cognito-oauth` is added.
  - Doc sections to extend: Rules, Edge cases, Mutations.
  - In AS-117, strict-managed passes even when `ALLOWED_EMAIL_DOMAINS` does not cover `ADMIN_CONTACT_EMAIL`. FR11 needs the opposite rule for Cognito.
  - **Twin:** `work-hub/server/src/auth/startup.rs`. `work-hub/server/tests/algo.rs` runs every row of this file unchanged. This is the same situation as strict-managed: Work Hub's `VALID_AUTH_MODES` is the shared list, and `SERVED_AUTH_MODES` excludes strict-managed through an extra "not supported by Work Hub yet" check.
- `docs/knowledgebase/twins-and-cross-cutting-rules.md`
  - "A rule change in either copy changes the doc rows, so both tests go red together."
  - New server env var rule: add a commented line to `release-template/.env.example`.
- `docs/knowledgebase/server-endpoint-map.md`
  - Guards legend: the `mode:<m>` tag.
  - Status conventions: 404 for a route inactive in the current mode.
  - "Auth flows (summary)" lists the modes and the Azure flow; it needs Cognito added.
  - Session cookie is `sameSite: lax` with a 1 h rolling lifetime. Lax works for the top-level GET callback.
- `docs/knowledgebase/test/scenarios.md` + `tests/scenarios/README.md`
  - Stand modes come from `tests/scenarios/modes.ts`.
  - A scenario declares its modes with `@mode-x` tags in the test title.
  - `stand.mjs` `startStand` creates the schema, spawns the ncc stand, waits for health, and handles `restartOnce`. Preflight uses `needsMailpit`.
  - Mode D is the most recent precedent for adding a stand mode.
- `docs/knowledgebase/test/contract-tests.md`
  - Contract rows live in the registry. The contract suite runs in Mode 3, so new mode routes get 404 rows, like `F03-azure-404`.
- `docs/qaa-overview/scenarios/01-auth-access-admin.md`
  - The stand-mode table (§0) and scenario list need mode E.
  - §7 says Azure SSO is not covered "until a stand with a fake OIDC provider" exists and reserves **S-AUTH-10** for "SSO login and auto-acceptance of invitations". That is a ready slot for the new scenario.
  - The total count line needs updating.
- `user-docs/authentication-modes.md`, `user-docs/server-configuration.md`, `user-docs/admin-managed-setup.md`, `user-docs/nav.json`
  - In-app help is generated from `user-docs/` (`npm run build:help`).
  - A new page needs a `nav.json` entry; strict-managed's precedent is `admin-managed-setup`.
  - `user-docs/security-hardening.md` §11 lists accepted risks, including "Azure matches users by email". Cognito should get the same entry.

**Existing patterns**
- `server/src/auth/auth.controller.ts`
  - `azure()`: random 16-byte hex `state` and `nonce` stored in `req.session` (`oauthState`, `oauthNonce`), then `res.redirect(url)`. The Cognito start route should mirror it and add the PKCE verifier.
  - `config()`: per-mode response shape; non-secret config only.
  - `logout()`: unchanged, 204.
- `server/src/auth/azure/azure-callback.controller.ts`
  - Reads the session values and deletes them immediately (single use).
  - `fail(detail, reason)` logs the detail and redirects to `/#/login?oauthError=…`.
  - Then: state check, token exchange, nonce check, email claim, `findOrCreateAutoProvisioned`, `acceptGrantedInvitations`, promisified `req.logIn`, `res.redirect('/')`.
  - It is a template for a `cognito/` folder with a service and a callback handler. The Cognito callback can live under `api/v1/auth` (no legacy path).
- `server/src/auth/azure/azure-auth.service.ts`
  - Builds its client lazily, not in the constructor, because `AuthModule` provides every service in every mode. A `CognitoAuthService` holding the discovery/JWKS cache should follow this.
- `server/src/auth/azure/azure-authority.ts`
  - `resolveAzureAuthority()` is the single source for a derived URL, shared by the service and the config response. Do the same for the Cognito authorize, token and logout URLs.
- `server/src/auth/auth.module.ts`: register the new controller and service here.
- `server/src/auth/guards/auth-mode.guard.ts`: `AllowedAuthModes(...modes: string[])`, a plain string list.
- `server/src/auth/config/auth-startup-validation.ts`
  - `VALID_AUTH_MODES`, the `switch` per mode, `requireNonEmpty()`.
  - `validateMode4()` has the URL check and the "empty-string scopes" rule.
  - `validateModeStrictManaged()` is exported because the bootstrap calls it.
  - `isAbsoluteHttpUrl` lives in `server/src/common/public-base-url.ts`.
  - No helper yet for "https, or http only for localhost / 127.0.0.1".
- `server/src/auth/config/allowed-email-domains.ts` `parseAllowedEmailDomains()` + `server/src/auth/auth.service.ts` `assertEmailDomainAllowed(email, context)`
  - Reuse both. The latter is mode-gated to Mode 3 and strict-managed, and its contexts are `'signup' | 'admin-create'`. It needs a Cognito context, or a separate check that redirects with `oauthError=domain` instead of throwing a 400.
- `server/src/database/bootstrap-strict-managed-admin.ts` `bootstrapStrictManagedAdmin(client, logger)`
  - Raw `pg` on the lock's client inside BEGIN/COMMIT.
  - Promote path: `role=admin`, `auth_sessions` deleted only when `to_regclass('auth_sessions')` exists, `api_keys` deleted.
  - Insert path: `INSERT … password_hash NULL, 'admin'`.
  - Mixed into this is the set-password token, the email and the SMTP rollback, none of which Cognito needs.
  - It is called from `server/src/database/database-init.ts` (step 5, under `MIGRATION_LOCK_KEY`) when `options.bootstrapAdmin === true && AUTH_MODE === 'strict-managed'`; only `main.ts` passes `bootstrapAdmin: true`.
  - It runs **before** AppModule validation, so a Cognito bootstrap must validate its own variables first.
- `server/src/users/users.service.ts`
  - `findOrCreateAutoProvisioned(email)` lower-cases the email and recovers from a unique-violation race. It gives **`admin` to the first user when `users` is empty**. FR11 forbids that in Cognito, so the role must be passed explicitly or the rule disabled for this mode.
  - `acceptGrantedInvitations(userId)` must be called from every login entry point.
  - `findByEmail` compares against the lower-cased value.
- `server/src/teams/teams.service.ts` ~L694–733
  - The force-invite branch auto-provisions through `findOrCreateAutoProvisioned`, and is disabled only in strict-managed (`force = false`).
- `server/src/admin/admin.service.ts` ~L60/L437 (`azure?: {…}` in the admin auth response) + `client/src/viewer/pages/admin/tabs/AdminAuthTab.tsx`
  - `MODE_LABELS`, `MODE_FIELD_NAMES` and the `data.azure` card are the pattern for the Admin Auth tab (FR7).
- Mode lists in `@AllowedAuthModes`:
  - `server/src/admin/admin-panel.controller.ts` (pending-registrations: `'none','password','password-confirm','azure-oauth'`).
  - `server/src/admin/admin.controller.ts` L60 (`reset-password-link`).
  - Each needs a decision on whether `cognito-oauth` belongs; for Azure it does.
- `server/src/auth/session.serializer.ts`
  - Has a mode-specific deserialize rule (strict-managed refuses accounts without `email_confirmed_at`). Precedent if Cognito ever needs a session-level rule.
- `server/src/common/security-headers.ts`
  - CSP `form-action 'self'`. Redirects and `window.location` navigations are unaffected.
- Client:
  - `client/src/models/auth.ts`: `AuthMode` union and `AuthConfig` (`azure?`).
  - `client/src/viewer/pages/login/LoginPage.tsx`: renders by `config.mode`; banners for `oauthError==='tenant'` and for anything else ("Sign in with Microsoft failed"). A `domain` code and a Cognito-worded generic message must be added.
  - `client/src/viewer/pages/login/AzureSignInButton.tsx`: a full-page `window.location.href` navigation, the template for a Cognito button labelled with `providerLabel`.
  - `client/src/viewer/api.ts` `logout()`.
  - **Two** logout handlers, `client/src/viewer/components/top-nav/UserMenu.tsx` `handleLogout` and `client/src/viewer/pages/main/MainNav.tsx` `handleLogout`. Both must navigate to `cognito.logoutUrl` in this mode.
  - `UserMenu` `canChangePassword` lists only the password modes, which correctly excludes Cognito.
- Scenarios:
  - `tests/scenarios/modes.ts`: `StandMode`, `AuthMode`, `STAND_MODES`, `MODES`, `isStandMode` and `parseModes` all hard-code `a`–`d`. `standEnv()` holds per-mode env; modes b and d already get `SESSION_SECRET` and `ADMIN_CONTACT_EMAIL`.
  - `scripts/scenarios/stand.mjs`: `SCHEMA_NAME_RE = /^scn_[abcd]_…/`, the `sessionSecret` / `adminEmail` branches for d, `modeDAdminEmail(runId)`.
  - `scripts/scenarios/run.mjs`, `preflight.mjs` (`needsMailpit`), and `playwright.scenarios.config.ts` (projects `mode-${mode}`).
  - `scripts/__tests__/scenarios-stand.test.js` hard-codes `['a','b','c','d']` in four places.
  - `tests/scenarios/helpers/auth-mode.ts`.
  - `tests/scenarios/fixtures/index.ts` `openSession()` branches per `authMode` (identify / strict-managed seed+login / signup+login). Mode e needs a branch that logs in through the mock IdP: a GET to `/api/v1/auth/cognito`, following redirects in an API context.
  - `tests/scenarios/auth/s-auth-07.spec.ts`: `MODE_ROUTES`, `EXISTS: Record<AuthMode,…>` (a type error until `cognito-oauth` is added), and `knownSecrets()`, which should add `COGNITO_CLIENT_SECRET`.
  - `tests/scenarios/auth/s-auth-11.spec.ts` (mode d) is the precedent for a whole-mode scenario.
- Contract: `server/test/contract/registry/f03-auth-modes.ts`.
  - Rows `F03-azure-404`, `F03-azure-callback-404` (with a `query`) and `F03-azure-callback-positive` (`kind: 'excluded'` with a reason) are the pattern for the Cognito routes.
- Health checks: `.claude/repo_config/repo-health-checks.json` `scenarios-b`/`-c`/`-d` entries (600 s, `finalOnly`, group `app`) are the template for `scenarios-e`. The CLAUDE.md text ("auth modes A/B/C/D") and `environmentNotes` must change in sync.
- Release / config:
  - `release-template/docker-compose.yml` L71–77 has the `AZURE_*` `environment:` entries, with the `AZURE_SCOPES` default trick.
  - `release-template/.env.example` L27 (mode list), L84–95 (commented Azure block).
  - `server/.env.example` L215–224 (Azure block).
  - `release-template/INSTALL.md` and `LOCAL-BUNDLE.md` also mention the modes.
- PoC: `docs/pocs/2026-12-03-1359-cognito-oidc/login.js` already has working built-in code for the authorize URL (PKCE S256, `identity_provider`), the `client_secret_basic` token exchange and the RS256 checks. It is the reference for the service.

**Open gaps**
- **No display-name storage.** `users` has only `id, email, password_hash, role, created_at, email_confirmed_at`, `generatePublicProfile` returns no name, and nothing anywhere uses a display name. FR5's "display name from `custom:user.givenname`/`surname` (fallback `name`)" needs a decision: a new column (migration, plus the `migrations-data-integrity` and `db-state-update` skills), or drop/defer it.
- **`jose` is not a dependency** (not in `server/package.json` or `node_modules`). It must be added. The server is `module: nodenext`, ncc-bundled, Node 26: check that the jose version bundles cleanly with ncc and works under jest for the algo spec.
- **No mock OIDC provider or JWKS helper exists anywhere** (no `jwks` or `openid-configuration` in the repo outside the PoC). It must be built from scratch. Requirements:
  - discovery, `/oauth2/authorize`, `/oauth2/token`, JWKS and `/logout`;
  - RS256 keys from `node:crypto`;
  - modes for tampered signature / wrong `aud` / wrong `iss` / expired / wrong `nonce` / missing email claims;
  - a way for a scenario to choose the next token's claims and fault;
  - start and stop from `stand.mjs` on a free port, with the stand's `COGNITO_ISSUER` / `COGNITO_DOMAIN` pointing at it (http on 127.0.0.1, which the localhost exception allows).
- **The stand mode set is hard-coded in many places** (regex `[abcd]`, `isStandMode`, `parseModes` error text, the stand test). Mode e must touch all of them, and the dev-stand (`--dev`) path too.
- **Work Hub twin of auth-startup validation.** Adding `cognito-oauth` changes AS-04's message and adds rows that `work-hub/server/tests/algo.rs` runs unchanged. The plan must extend `work-hub/server/src/auth/startup.rs` with the shared Cognito rules (and probably a "not supported by Work Hub yet" refusal, as for strict-managed), or decide otherwise. Either way it means running the Work Hub `test:algo` check.
- **Domain check placement.** `assertEmailDomainAllowed` throws a 400 `BadRequestException` and is mode-gated. The callback needs a redirect with a new coarse code (e.g. `oauthError=domain`) plus a matching `LoginPage` message. No such code exists yet.
- **Bootstrap without email.** No existing function does strict-managed's account logic without the token, email and SMTP. The plan must decide between extracting a shared core and writing a sibling. It also needs a `database-init.ts` branch for `cognito-oauth` and a validation call inside the bootstrap (it runs before AppModule validation).
- **New startup rules have no precedent:**
  - `ADMIN_CONTACT_EMAIL` must be covered by `ALLOWED_EMAIL_DOMAINS`; strict-managed explicitly does not apply the list (AS-117).
  - "https, or http only for localhost/127.0.0.1" needs a new helper.
  - The empty-string `COGNITO_SCOPES` / `COGNITO_EMAIL_CLAIM` behaviour is undecided (Azure refuses an empty `AZURE_SCOPES`).
- **The first-user-admin rule in `findOrCreateAutoProvisioned`** must not apply in Cognito (FR11). Force-invite in `teams.service.ts` also auto-provisions accounts through it in this mode, possibly for a domain outside the list. The plan must decide whether force-invite stays enabled in Cognito mode and whether it honours the domain list.
- **Mode lists on the admin routes** (`reset-password-link`, pending-registrations) need an explicit include/exclude decision for `cognito-oauth`.
- **No algorithm doc covers the claim → email mapping** (claim fallback, lower-casing, domain check, "no email" refusal). Under the test policy that is scenario-only, unless the plan adds a new algorithm doc and rows file.
- The `docs/qaa-overview/scenarios/01-auth-access-admin.md` §7 note and question 5 ("fake OIDC stand") should be resolved or updated once the mock exists.

Note: structure was confirmed with grep; the `ce` graph was not refreshed or queried.
