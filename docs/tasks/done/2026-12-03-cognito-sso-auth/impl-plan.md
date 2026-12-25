# Implementation plan — Sign-In via AWS Cognito (`AUTH_MODE=cognito-oauth`)

## TL;DR

- **New sixth auth mode `cognito-oauth`, built as a sibling of Mode 4 (Azure)**: a `server/src/auth/cognito/`
  folder (service + callback controller) mirroring `auth/azure/`, the same session-stored
  `state`/`nonce` (+ PKCE verifier), the same coarse `oauthError` redirects, the same
  `findOrCreateAutoProvisioned` + `acceptGrantedInvitations` login tail. No generic OIDC abstraction
  over Azure — rejected: Mode 4 uses MSAL, so a shared layer would rewrite working code for no gain.
- **New dependency `jose@6`** (ID-token / JWKS verification); authorize and token calls are plain Node
  `fetch`, as in the PoC. No `openid-client`, no AWS SDK. `jose@6` is ESM-only: the server's base
  jest block gets `transformIgnorePatterns: ["/node_modules/(?!jose/)"]` so the contract suite (which
  loads `AppModule`) still runs; ncc bundles it unchanged — proven by
  [PoC jose-cjs-jest](../../../pocs/2026-12-03-1428-jose-cjs-jest/README.md). Rejected (owner's
  choice, 2026-12-03): `aws-jwt-verify` (works without the jest change, but needs a custom JWKS
  fetcher for the http mock and hand-written `nonce`/`token_use` checks), the superseded CJS `jose@5`
  line, and hand-rolled `node:crypto` verification.
- **First admin from `ADMIN_CONTACT_EMAIL` at startup**: the account logic of
  `bootstrapStrictManagedAdmin()` (leave admin / promote + drop sessions and API keys / insert
  password-less admin) is extracted into one shared core used by both strict-managed and the new
  mode; the Cognito path has no token, no email, no SMTP. In this mode auto-provisioning never makes
  the first user admin.
- **Display name (FR5)**: new nullable column `users.display_name` (additive migration, no
  backfill), written only by Cognito sign-in, returned as `display_name` by `/auth/me` and the admin
  users list, shown in the user menu and the Admin → Users table with the email as fallback. Other
  modes leave it `NULL`, so their UI is unchanged.
- **Work Hub twin**: the shared startup rows (`auth-startup-config.json`) gain the Cognito rules, so
  `work-hub/server/src/auth/startup.rs` implements the same rules and then refuses the mode with
  "not supported by Work Hub yet" — exactly the strict-managed precedent.
- **Scenarios get stand mode `e`** with a small in-process Node mock OIDC provider (no container, works
  offline) and a new `scenarios-e` final-only health check.
- **External surface**: two new mode-gated routes (`GET /api/v1/auth/cognito`, `GET
  /api/v1/auth/cognito/callback`), new `cognito` block in `GET /api/v1/auth/config` and the admin
  auth config, new `COGNITO_*` env vars and
  `oauthError` codes `domain` / `email`; one nullable column `users.display_name` and a
  `display_name` field in the user profile and admin users list; everything additive — installs that
  do not set the mode see no change.

## Reference

[requirements.md](requirements.md) · PoCs: [cognito-oidc](../../../pocs/2026-12-03-1359-cognito-oidc/README.md),
[jose-cjs-jest](../../../pocs/2026-12-03-1428-jose-cjs-jest/README.md)

## Architecture decisions

- Derived Cognito URLs (authorize, token, logout, discovery) come from one pure helper next to the
  service, as `resolveAzureAuthority()` does for Azure, so the start route, the token exchange and
  the config response cannot drift.
- `CognitoAuthService` builds its state lazily (discovery document and `jose` remote JWKS on first
  sign-in, cached for the process; `jose`'s remote JWKS refetches on an unknown `kid`), because
  `AuthModule` provides every service in every mode and startup must never call Cognito.
- Token exchange uses `client_secret_basic` with the PKCE verifier (the PoC path); only `id_token` is
  read, all tokens are discarded after the session is established; userInfo is never called.
- ID-token checks: `algorithms: ['RS256']`, `issuer = COGNITO_ISSUER`, `audience = COGNITO_CLIENT_ID`,
  `clockTolerance: 60`, then `token_use === 'id'` and `nonce` equal to the session value.
- Email: claim named by `COGNITO_EMAIL_CLAIM`, else `email`; trimmed and lower-cased; non-string or
  empty → refused with `oauthError=email`.
- Display name: `custom:user.givenname` + `' '` + `custom:user.surname` (each trimmed, empty parts
  dropped), else `name`; if the result is non-empty and differs from the stored value it is written
  after `findOrCreateAutoProvisioned`; an empty result never clears a stored name. No length cap
  beyond the column type (`text`). Shared method: `UsersService.updateDisplayName(userId, name)`.
- The profile object (`generatePublicProfile`) and the admin users list gain `display_name: string |
  null`; the client renders `display_name ?? email`.
- Domain allow-list: the callback checks the email with a non-throwing predicate over
  `parseAllowedEmailDomains` and refuses with `oauthError=domain` **before**
  `findOrCreateAutoProvisioned`, for new and existing users alike. `assertEmailDomainAllowed` is left
  as is (its callers are unreachable or strict-only in this mode).
- `findOrCreateAutoProvisioned` never assigns `admin` in `cognito-oauth` (the first-user rule stays for
  the other modes); force-invite keeps its current behaviour, as in Mode 4.
- Admin routes are **not** opened to `cognito-oauth`: pending registrations (resend mails confirm
  links, SMTP is not required here) and reset-password-link (its target `/auth/reset-password` is 404
  here) stay 404, following the strict-managed precedent rather than Azure parity.
- Bootstrap: the account core is `ensureContactAdmin(client, email, logger) → 'kept' | 'promoted' |
  'inserted'` (raw `pg` on the migration-lock client, inside the caller's transaction, same SQL as
  today: promotion sets `role=admin`, clears `password_hash` and `email_confirmed_at`, voids the
  account's outstanding `password_reset_tokens`, deletes its `auth_sessions` and `api_keys` — so a
  later switch back to a password mode cannot reuse an old password); strict-managed wraps it with
  its token/email/SMTP steps unchanged, `cognito-oauth` calls it alone. `database-init.ts` calls the Cognito bootstrap under the migration lock when `bootstrapAdmin`
  is set and the mode is `cognito-oauth`, after running the mode's exported startup validator (the
  bootstrap runs before `AppModule` validation, as for strict-managed).
- Startup validation: new `validateModeCognito()` in `auth-startup-validation.ts`, exported for the
  bootstrap. Rules, in order: required non-empty `COGNITO_ISSUER`, `COGNITO_DOMAIN`,
  `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_REDIRECT_URI`, `COGNITO_LOGOUT_URI`,
  `ADMIN_CONTACT_EMAIL` (valid email); URL vars must be absolute `https`, or `http` only for host
  `localhost` / `127.0.0.1` (new small helper next to `isAbsoluteHttpUrl`); `COGNITO_SCOPES` and
  `COGNITO_EMAIL_CLAIM` when **set but blank** are refused (same rule as `AZURE_SCOPES`), unset means
  the default; `COGNITO_SCOPES` must contain `openid`; with `ALLOWED_EMAIL_DOMAINS` set, the
  `ADMIN_CONTACT_EMAIL` domain must be in it. SMTP is not required. Each rule is a row in
  `auth-startup-config.json` (AS-118 onward); AS-04's mode list gains `cognito-oauth`.
- Login-page error codes (`/#/login?oauthError=<code>`): `domain` (email domain not allowed),
  `email` (no email claim), anything else → generic "Sign in with <providerLabel> failed". Detail
  only in the server log.
- `providerLabel` = `COGNITO_IDENTITY_PROVIDER` when set, otherwise `AWS Cognito`.
- Scenario mock OIDC provider: one Node module under `tests/scenarios/helpers/`, started in-process
  by `scripts/scenarios/stand.mjs` for mode `e` on a free `127.0.0.1` port and stopped with the stand.
  It serves issuer discovery + JWKS at `/<pool-id>/…`, `/oauth2/authorize` (no form: redirects back
  immediately with a code for the queued login), `/oauth2/token` (checks basic auth and PKCE),
  `/logout` (redirects to `logout_uri`). A control endpoint `POST /__mock/next-login` with
  `{ claims, fault?: 'signature' | 'aud' | 'iss' | 'expired' | 'nonce' }` sets what the next code
  yields. The stand sets `COGNITO_ISSUER` / `COGNITO_DOMAIN` to it and exposes its URL to the tests
  the same way the stand base URL reaches them.

## External surface

**API**

| Endpoint | Change | Contract | Compat |
|---|---|---|---|
| `GET /api/v1/auth/cognito` | new | Public. `@AllowedAuthModes('cognito-oauth')` (404 in other modes). Stores `state`, `nonce`, PKCE verifier in the session; `302` to `<COGNITO_DOMAIN>/oauth2/authorize?response_type=code&client_id&redirect_uri&scope&state&nonce&code_challenge&code_challenge_method=S256[&identity_provider]`. | additive |
| `GET /api/v1/auth/cognito/callback?code&state` (or `?error&error_description`) | new | Public, mode-gated as above. Single-use session values. Success: Log Hub session established, `302 /`. Failure: `302 /#/login?oauthError=<state\|token\|email\|domain\|provider>` (coarse; only `email`/`domain` get their own UI text). | additive |
| `GET /api/v1/auth/config` | extended | In `cognito-oauth` returns `{ mode: 'cognito-oauth', cognito: { signInUrl: '/api/v1/auth/cognito', logoutUrl: '<COGNITO_DOMAIN>/logout?client_id=…&logout_uri=…', providerLabel } }`. No secret. Other modes unchanged. | additive (new enum value + optional field) |
| Admin auth config (`AdminService.getAuthConfig`, Admin → Auth tab) | extended | Optional `cognito: { issuer, domain, clientId, redirectUri, logoutUri, scopes, identityProvider \| null, emailClaim }`; never the secret. | additive |
| User profile responses (`GET /api/v1/auth/me` and every route returning `generatePublicProfile`) | extended | New field `display_name: string \| null`. | additive (old clients ignore it) |
| Admin users list (the route behind Admin → Users) | extended | Each row gains `display_name: string \| null`. | additive |
| Admin pending-registrations routes, `POST …/:userId/reset-password-link` | unchanged | Stay 404 in `cognito-oauth` (not added to their mode lists). | — |
| `POST /api/v1/auth/logout` | unchanged | `204`; the client then navigates to `cognito.logoutUrl`. | — |

**DB**

- `users.display_name` — new, `text`, nullable, no default, no index (never filtered on). Drizzle
  migration adding the column; no backfill (existing rows stay `NULL` and fill on their next Cognito
  sign-in). Backward compatible: older server versions never select it, and downgrade leaves an
  unused nullable column. Column comment and `db_state.sql` per the `db-state-update` skill.
- The bootstrap writes `users` / deletes `auth_sessions` and `api_keys` rows with the existing
  columns, exactly as strict-managed does. Export/import is unaffected (it carries owner emails, not
  `users` rows).

**Other**

- **Env vars (server)**: `AUTH_MODE=cognito-oauth`; `COGNITO_ISSUER`, `COGNITO_DOMAIN`,
  `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_REDIRECT_URI`, `COGNITO_LOGOUT_URI`
  (required); `COGNITO_SCOPES` (default `openid email profile`), `COGNITO_IDENTITY_PROVIDER`
  (optional), `COGNITO_EMAIL_CLAIM` (default `custom:user.mail`); reused `ADMIN_CONTACT_EMAIL`
  (required in this mode), `ALLOWED_EMAIL_DOMAINS` (honoured in this mode). Validation rules per
  Architecture decisions. Additive: other modes ignore them.
- **Release kit**: `release-template/.env.example` gets the mode in its list and a commented
  `COGNITO_*` block; `release-template/docker-compose.yml` needs no `environment:` entries (the `app`
  service reads `env_file: .env`, so no blank-default trap); `INSTALL.md` / `LOCAL-BUNDLE.md` mode
  lists; `server/.env.example` Cognito block. Additive.
- **External integration**: the configured Cognito user pool — discovery + JWKS (`COGNITO_ISSUER`),
  `/oauth2/authorize`, `/oauth2/token`, `/logout` (`COGNITO_DOMAIN`). Callback URL to register:
  `<base>/api/v1/auth/cognito/callback`; sign-out URL: `<base>/`.
- **Client contract**: `AuthMode` union gains `'cognito-oauth'`; `oauthError` codes `email` and
  `domain`. Client and server ship together.
- **Server dependency / tooling**: `jose@6` in `server/package.json`; `transformIgnorePatterns` in the
  base jest block (inherited by `jest.contract.config.js`).
- **Work Hub**: `AUTH_MODE=cognito-oauth` is refused at Work Hub startup with "not supported by Work
  Hub yet; use one of …"; its accepted modes are unchanged.
- **Hook**: unaffected (API keys).
- **Dev tooling**: scenario stand mode `e` (`--mode e`), schema prefix `scn_e_…`, a `scenarios-e`
  check in `repo-health-checks.json` (final-only, 600 s, group `app`) and the CLAUDE.md test table.

## Test coverage plan

- **Algorithm** — `docs/knowledgebase/algorithms/auth-startup-config.md` + rows
  `docs/algorithm-examples/auth-startup-config.json` (AS-04 updated, AS-118+ for every new rule and
  edge case); picked up unchanged by the server table test and by `work-hub/server/tests/algo.rs`.
- **API contract** — rows in `server/test/contract/registry/f03-auth-modes.ts` for both new routes
  (404 in the contract suite's Mode 3, callback-positive `excluded` with a reason, as the Azure rows);
  the admin routes' mode-list change gets no new row (their existing rows already run in Mode 3).
- **Scenario** — reserved **S-AUTH-10** (`tests/scenarios/auth/`, `@mode-e`): sign-in through the mock
  (AC1 positive), each fault refused (AC1), `identity_provider` present/absent (AC3), case-insensitive
  match / `email` fallback / no email / `cognito:username` never stored / display name from
  given+surname, `name` fallback, kept when absent, shown in the user menu (AC4), logout lands on the
  mock `/logout` with `client_id` + `logout_uri` and `/auth/me` is 401 (AC5), config response and SSO
  button (AC6), domain allow-list for new and existing users with no row created (AC11),
  `ADMIN_CONTACT_EMAIL` → admin, others → user, pre-existing non-admin promoted and loses API keys
  (AC12 — the promotion case relies on the stand's between-starts seed, Chunk 7). AC3 "without it" and
  AC11 "unset" use a second stand env variant only if the scenario cannot cover them through the
  mode's default env — otherwise assert the default env side only.
- **Scenario** — `tests/scenarios/auth/s-auth-07.spec.ts`: new routes in the per-mode route table
  (AC10) and `COGNITO_CLIENT_SECRET` in `knownSecrets()` (AC6, no secret leak).
- Build-script tests: `scripts/__tests__/scenarios-stand.test.js` mode lists include `e` (existing
  file, existing kind).

## Visual/UX notes

- Login page in `cognito-oauth`: one full-width "Sign in with <providerLabel>" button, same component
  pattern as `AzureSignInButton`; error banner above it for `domain` ("Your email domain is not
  allowed on this server — ask your administrator") and `email` ("Your identity provider did not
  send an email address"), generic text otherwise.
- Admin → Auth tab: mode label "AWS Cognito (OIDC)" and a card with the non-secret config fields,
  like the Azure card.
- User menu: the display name as the primary line with the email under it when `display_name` is
  set; email only otherwise (all other modes look as today). Admin → Users table: a "Name" column
  (empty cell when `NULL`).
- The user menu shows no "Change password" in this mode (already true: `canChangePassword` lists only
  password modes).

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Startup validation + algorithm rows | 4 | First: every later server chunk validates through it |
| 2 | Work Hub startup twin | 3 | Needs chunk 1's rows; Rust only |
| 3 | First-admin bootstrap | 5 | Uses chunk 1's exported validator |
| 4 | `users.display_name` column and profile field | 4 | Schema before the flow that writes it |
| 5 | Cognito sign-in flow (server) | 6 | Uses chunks 1, 3 and 4; adds contract rows |
| 6 | Client: login, logout, name, admin tabs | 5 | Consumes the API from chunks 4–5 per External surface |
| 7 | Scenario stand mode E + mock OIDC provider | 6 | Stand plumbing only; consumes the env contract |
| 8 | Scenarios S-AUTH-10 and S-AUTH-07 | 4 | Needs chunks 5–7 |
| 9 | Release kit, user docs, KB | 5 | Last; documents the final behaviour |

### Chunk 1 — Startup validation + algorithm rows
The server refuses to start in `cognito-oauth` with a bad config, with messages naming the variable.
Where: `server/src/auth/config/auth-startup-validation.ts`, `server/src/common/public-base-url.ts`,
`docs/knowledgebase/algorithms/auth-startup-config.md`, `docs/algorithm-examples/auth-startup-config.json`
- [ ] `cognito-oauth` is in `VALID_AUTH_MODES`; exported `validateModeCognito()` enforces every rule listed in Architecture decisions, first failure wins
- [ ] An `https`-or-loopback-`http` URL helper exists and is used for the four Cognito URL variables
- [ ] The algorithm doc's Rules / Edge cases / Mutations describe the new mode; AS-04 is updated and rows AS-118+ cover each rule (missing var, bad URL, `http` non-loopback, blank scopes/claim, scopes without `openid`, missing/invalid `ADMIN_CONTACT_EMAIL`, admin domain outside `ALLOWED_EMAIL_DOMAINS`, a valid minimal and a valid full config)
- [ ] Server lint, typecheck and algorithm tests pass

### Chunk 2 — Work Hub startup twin
Work Hub's copy of the startup rules matches the shared rows and refuses to serve the new mode.
Where: `work-hub/server/src/auth/startup.rs` (and its `AuthMode` enum)
- [ ] The shared validator implements the same Cognito rules with the same messages, so every row of `auth-startup-config.json` passes in `work-hub/server/tests/algo.rs`
- [ ] `AuthSettings::from_env` refuses `AUTH_MODE=cognito-oauth` with "not supported by Work Hub yet; use one of …", as for strict-managed; `SERVED_AUTH_MODES` is unchanged
- [ ] Work Hub `npm run lint` and `npm run test:algo` pass

### Chunk 3 — First-admin bootstrap
On startup in `cognito-oauth`, `ADMIN_CONTACT_EMAIL` is guaranteed to be an `admin` account, with no email sent.
Where: `server/src/database/bootstrap-strict-managed-admin.ts` (or a sibling file), `server/src/database/database-init.ts`
- [ ] The shared account core `ensureContactAdmin` (per Architecture decisions) is used by both strict-managed and Cognito; strict-managed behaviour is unchanged
- [ ] In `cognito-oauth`, under the migration lock: an existing admin is left alone, a non-admin is promoted and loses its sessions and API keys, a missing account is inserted as a password-less admin; SMTP is never required
- [ ] Promotion clears exactly what strict-managed promotion clears today (per Architecture decisions)
- [ ] The Cognito bootstrap runs `validateModeCognito()` first and stops startup on its error
- [ ] Server lint and typecheck pass

### Chunk 4 — `users.display_name` column and profile field
The user record can hold a display name and every profile / admin users response carries it.
Where: `server/src/database/schema/`, the drizzle migrations folder, `docs/knowledgebase/db_state.sql`, `server/src/users/users.service.ts`, `server/src/auth/auth.service.ts` (`generatePublicProfile`), `server/src/admin/` (users list)
- [ ] A drizzle migration adds `users.display_name` per External surface (DB), with a column comment; it applies on a clean DB and on the dev DB, and `db_state.sql` is regenerated (`migrations-data-integrity`, `db-state-update` skills)
- [ ] `UsersService.updateDisplayName(userId, name)` exists per Architecture decisions
- [ ] `generatePublicProfile` and the admin users list return `display_name` per External surface; contract registry rows whose response shape includes these objects are updated
- [ ] Server lint and typecheck pass

### Chunk 5 — Cognito sign-in flow (server)
A user can sign in through a Cognito pool and the server reports the mode's non-secret config.
Where: `server/src/auth/` (new `cognito/` folder, `auth.controller.ts`, `auth.service.ts`, `auth.module.ts`), `server/src/users/users.service.ts`, `server/src/admin/` (auth config, mode lists), `server/package.json`, `server/test/contract/registry/f03-auth-modes.ts`
- [ ] `jose@6` is a server dependency and the base jest block has the `transformIgnorePatterns` from TL;DR; server algorithm tests and `npm run build` still pass
- [ ] `GET /api/v1/auth/cognito` and its callback behave per External surface (PKCE S256, `state`/`nonce` single-use, `identity_provider` only when configured), with ID-token checks, email extraction, domain check and error codes per Architecture decisions
- [ ] Successful callback auto-provisions with role `user` (never `admin` in this mode), updates the display name per Architecture decisions, accepts granted invitations and lands on `/`; tokens are not stored and no secret or token is logged
- [ ] `GET /api/v1/auth/config` and the admin auth config return the `cognito` blocks per External surface; admin route mode lists are unchanged
- [ ] Contract registry has rows for both new routes; `npm run test:contract` route meta-test passes
- [ ] Server lint and typecheck pass

### Chunk 6 — Client: login, logout, name, admin tabs
The UI signs in, shows errors, shows the user's name and logs out through Cognito.
Where: `client/src/models/auth.ts`, `client/src/viewer/pages/login/`, `client/src/viewer/components/top-nav/UserMenu.tsx`, `client/src/viewer/pages/main/MainNav.tsx`, `client/src/viewer/pages/admin/tabs/` (Auth and Users tabs)
- [ ] `AuthMode`/`AuthConfig` include the mode and its `cognito` block, and the user/admin-user models include `display_name`, per External surface
- [ ] The user menu and the Admin → Users table show the display name per Visual/UX notes; other modes look unchanged
- [ ] The login page shows the "Sign in with <providerLabel>" button and the `domain` / `email` / generic error banners per Visual/UX notes
- [ ] Both logout handlers, after `POST /api/v1/auth/logout`, navigate to `cognito.logoutUrl` in this mode; other modes unchanged
- [ ] The Admin → Auth tab shows the mode label and the non-secret Cognito card; client lint and typecheck pass

### Chunk 7 — Scenario stand mode E + mock OIDC provider
`npm run test:scenarios -- --mode e` brings up a stand signed in through an offline mock provider.
Where: `tests/scenarios/modes.ts`, `tests/scenarios/helpers/` (mock provider, `auth-mode.ts`), `tests/scenarios/fixtures/index.ts`, `scripts/scenarios/` (`stand.mjs`, `run.mjs`, `preflight.mjs`, `dev-stand.mjs` if it lists modes), `playwright.scenarios.config.ts`, `scripts/__tests__/scenarios-stand.test.js`, `.claude/repo_config/repo-health-checks.json`, `CLAUDE.md`
- [ ] Mode `e` is a stand mode everywhere modes `a`–`d` are listed (types, parsers, schema-name regex, Playwright projects, build-script tests), needs no Mailpit, and gets `AUTH_MODE=cognito-oauth`, a per-run `ADMIN_CONTACT_EMAIL`, `SESSION_SECRET` and the `COGNITO_*` vars pointing at the mock
- [ ] Mode `e` uses the stand's `restartOnce`: between the two starts the stand demotes the bootstrap-inserted `ADMIN_CONTACT_EMAIL` account to `user` and gives it an API key (direct SQL on the `scn_e_*` schema), so the second start exercises the promotion path (AC12)
- [ ] The mock OIDC provider per Architecture decisions (discovery, JWKS, authorize, token with basic auth + PKCE check, logout, `POST /__mock/next-login` with the five faults) starts and stops with the stand and uses only Node built-ins
- [ ] `openSession()` has a mode-`e` branch that queues a login on the mock and follows the redirect chain to an authenticated session
- [ ] `scenarios-e` exists in `repo-health-checks.json` (final-only, 600 s, group `app`) and the CLAUDE.md test table and "auth modes" wording list mode E; `npm run test:scripts` and `npm run typecheck:tests` pass

### Chunk 8 — Scenarios S-AUTH-10 and S-AUTH-07
The acceptance criteria are checked end to end on the mode-E stand.
Where: `tests/scenarios/auth/` (new `s-auth-10.spec.ts`, `s-auth-07.spec.ts`), `docs/qaa-overview/scenarios/01-auth-access-admin.md`
- [ ] S-AUTH-10 (`@mode-e`) covers AC1, AC3, AC4, AC5, AC6, AC11 and AC12 as listed in the Test coverage plan
- [ ] S-AUTH-07's route table includes both new routes for every mode (404 outside `cognito-oauth`) and `knownSecrets()` includes `COGNITO_CLIENT_SECRET` (AC10)
- [ ] The QA overview lists stand mode E and S-AUTH-10, and its "no fake OIDC stand" note is updated
- [ ] `npm run test:scenarios -- --dev --mode e --only scenarios --grep "@S-AUTH-10|@S-AUTH-07"` passes, and S-AUTH-07 still passes in modes a–d

### Chunk 9 — Release kit, user docs, KB
Admins can set the mode up from the shipped docs alone (offline).
Where: `release-template/` (`.env.example`, `INSTALL.md`, `LOCAL-BUNDLE.md`), `server/.env.example`, `user-docs/` (`authentication-modes.md`, `server-configuration.md`, `security-hardening.md`), `docs/knowledgebase/` (`authorization-and-authentificaiton.md`, `deployment-auth-mode.md`, `server-endpoint-map.md`, `twins-and-cross-cutting-rules.md` if it lists twins' rules, `index.md` if a file is added)
- [ ] `release-template/.env.example` and `server/.env.example` list the mode and a commented `COGNITO_*` block with defaults; `INSTALL.md` / `LOCAL-BUNDLE.md` mode lists include it (AC7)
- [ ] `user-docs/authentication-modes.md` has a Cognito setup section: required vars, callback and sign-out URLs to register, `identity_provider`, email claim, first-admin and domain rules; `server-configuration.md` lists the vars; `security-hardening.md` records "Cognito matches users by email" as an accepted risk
- [ ] `npm run build:help` puts the setup section into the in-app help (AC7)
- [ ] The KB articles describe the mode, its routes, the bootstrap, `users.display_name` and the Work Hub refusal; "five modes" wording updated
- [ ] Every edited KB article keeps OKF v0.3 front matter with `generated.at` updated
