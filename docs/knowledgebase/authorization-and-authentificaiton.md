---
type: "Overview"
title: "Authorization and Authentication"
description: "The six configurable auth modes (incl. strict-managed admin-provisioned accounts and cognito-oauth AWS Cognito OIDC sign-in), their env vars, per-mode route gating, the auth security hardening (TRUST_PROXY, brute-force login delay, self-service password change and account deletion), how Mode 1's localhost gate works inside a container, the per-team access modes and the four team roles (owner, manager as co-owner, ADLC trainer as session reader, member) that decide whose sessions and prompts a caller may read and who manages the team, and the 2026-12-04 public-deploy hardening: Cognito provider policy and subject binding, session cookie name, user disable / admin rename rules, API-key format 2 and failed-key throttle, logged security events, team reads limited to current members' repository rows and 404-for-not-yours; the Mode 1 identity hint header X-LogHub-Identify-As used by the VS Code extension's frames; the M2M token (X-LogHub-M2M-Token) of a larger platform; and personal access tokens (Authorization: Bearer lhp_…) that read as their owner."
tags:
  - auth
generated: { by: "claude-code", at: "2026-12-27T17:30:00+04:00" }
---

# Authorization and Authentication

## Gotchas

- The app-level `admin` role grants **no** session-data access: an admin sees an empty session list
  for another user's personal repo and gets only their team role's rights in a team. Never add a
  `role === 'admin'` branch to a data-access check. To view someone's sessions, sign in as the owner
  (2c2b2d2; [The admin role grants no data access](#the-admin-role-grants-no-data-access)).
- A team view reads only repository rows owned by **current members**, never a caller-chosen
  `repoId`, and "not yours" answers the same 404 as "does not exist" (FR-1 … FR-6 of
  `2026-12-04-public-deploy-hardening`; [Team repository rows](#team-repository-rows-current-members-only)).
  Never re-add a `[repoId]` fallback or a 403 that tells an outsider the object exists.

Authentication is server-side session-based (`express-session` + `connect-pg-simple`, `auth_sessions`
table), unchanged across all six modes — `SessionAuthGuard`/`SessionSerializer` don't vary by mode. What varies is
**how a session gets established in the first place**, controlled by a single env var:

## `AUTH_MODE` — one of six mutually exclusive modes

| Value              | Mode                                     | How a session is established                                                                               |
|--------------------|------------------------------------------|------------------------------------------------------------------------------------------------------------|
| `none`             | Mode 1 — no auth                         | `POST /api/v1/auth/identify { email }`, localhost-only (`127.0.0.1`/`::1`, plus the container's own private default gateway when containerized — see [Mode 1 inside a container](#mode-1-inside-a-container)), auto-provisions on first sight |
| `password`         | Mode 2 — email + password                | Today's signup/login, no email confirmation step                                                           |
| `password-confirm` | Mode 3 — email + password + confirmation | Like Mode 2, but the account is unusable until the emailed confirmation link is clicked                    |
| `azure-oauth`      | Mode 4 — Azure Entra ID (OAuth/OIDC)     | `GET /api/v1/auth/azure` → Microsoft → `GET /api/auth/callback`, via `@azure/msal-node`                    |
| `strict-managed`   | Strict managed (admin-provisioned users) | Email + password login, **no self sign-up**: only an admin creates accounts, each gets an emailed set-password link; the first admin is bootstrapped from `ADMIN_CONTACT_EMAIL` (see [Strict-managed mode](#strict-managed-mode-admin-provisioned-accounts)) |
| `cognito-oauth`    | AWS Cognito (OIDC)                       | `GET /api/v1/auth/cognito` → Cognito hosted UI (optionally straight to a federated IdP) → `GET /api/v1/auth/cognito/callback`, code + PKCE, ID token verified with `jose`; the admin is bootstrapped from `ADMIN_CONTACT_EMAIL` (see [Cognito mode](#cognito-mode-aws-cognito-oidc)) |

The admin Auth tab labels `strict-managed` "Strict managed — admin-created accounts only (Mode 5)" and
`cognito-oauth` "AWS Cognito (OIDC)".

Validated fail-fast at startup (`server/src/auth/config/auth-startup-validation.ts`, called from
`app.module.ts`) — the server refuses to start with an unrecognized `AUTH_MODE` (the error lists all six values), or
with the active mode's own required config missing (e.g. `AZURE_CLIENT_SECRET` for Mode 4,
`ADMIN_CONTACT_EMAIL`/`SMTP_HOST`/`SMTP_PORT`/`SMTP_FROM` for Mode 3 and strict-managed). Further startup rules:

- **strict-managed** (`validateModeStrictManaged()`, exported because the admin bootstrap calls it too): `PUBLIC_BASE_URL`
  required and an absolute `http(s)` URL **regardless of `NODE_ENV`** — every way in is an emailed link — then
  `ALLOWED_EMAIL_DOMAINS` parsed, `ADMIN_CONTACT_EMAIL` required and a valid email, then `validateSmtpBlock()`. Same order
  as Mode 3. See [auth-startup-config](algorithms/auth-startup-config.md).
- **cognito-oauth** (`validateModeCognito()`, exported for its bootstrap too): the six `COGNITO_*` URLs/ids and
  `ADMIN_CONTACT_EMAIL` required; URL vars absolute `https` (`http` only for `localhost`/`127.0.0.1`);
  `COGNITO_SCOPES` / `COGNITO_EMAIL_CLAIM` refused when set but blank; scopes must contain `openid`; with
  `ALLOWED_EMAIL_DOMAINS` set the admin's domain must be in it. No SMTP. See [Cognito mode](#cognito-mode-aws-cognito-oidc).
- **Modes 2 and 3 in production** (`isProduction()` = `NODE_ENV === 'production'`, `server/src/common/runtime-env.ts`;
  set by the Dockerfile runtime stage and the release bundle `.env`, never by dev/e2e) require `PUBLIC_BASE_URL` to be
  an absolute `http(s)` URL (`validateMode2` / `validateMode3`). Outside production it is optional.
- **Mode 3** also validates `ALLOWED_EMAIL_DOMAINS` (see the allow-list section below).
- **Mode 4** requires `AZURE_TENANT_ID` to be a tenant GUID (see the Azure tenant section below). **Mode 1 requires no config at all** — no
fixed/env-configured identity exists in this mode; Modes 1 and 4 and `cognito-oauth` never use SMTP (no transporter, no connection).

**SMTP per mode.** The `SMTP_*` block (`SMTP_HOST`/`SMTP_PORT`/`SMTP_FROM`, port an integer 1–65535) is checked by one
shared `validateSmtpBlock()` in `auth-startup-validation.ts`:

- **Mode 2 (`password`) — SMTP is optional.** `validateMode2()` calls `validateSmtpBlock()` only when `SMTP_HOST`
  (trimmed) is non-empty; when it is unset (or whitespace) every other `SMTP_*` value is ignored. With SMTP set, a relay
  that cannot be reached at startup only logs the warning
  `SMTP connection warm-up failed (will retry lazily on first send): <err>`. Without SMTP, password reset is
  unavailable: `GET /api/v1/auth/config` returns `passwordResetAvailable: false`, the login page shows "Forgot
  password?" disabled with the hint "SMTP server is not configured", and `POST /api/v1/auth/forgot-password` answers
  `{ email_delivery: 'failed' }` without issuing a token. `ADMIN_CONTACT_EMAIL` stays optional.
- **Mode 3 (`password-confirm`) — SMTP is required and must be reachable.** `validateMode3()` always calls
  `validateSmtpBlock()`, and `MailService.onModuleInit()` verifies the relay: a failed `verify()` throws
  `SMTP relay <host>:<port> is unreachable; AUTH_MODE=password-confirm requires a working relay: <err>`, so the app
  does not start (`main.ts` → `logFatalError` → exit 1; the cluster crash budget then stops the instance). The
  account is unusable until the confirmation email is delivered, so the mode cannot run without a relay. Under
  `NODE_ENV=test` (the contract suite runs Mode 3 with no relay) the failure stays a warning, like Mode 2.
- **strict-managed — SMTP is required and must be reachable, exactly as Mode 3.** `MailService` lists it in
  `SMTP_AUTH_MODES` and `SMTP_REQUIRED_AUTH_MODES`; the fail-fast message names the active mode
  (`… AUTH_MODE=strict-managed requires a working relay: …`). The transporter itself is built by
  `createSmtpTransport()` (`server/src/mail/smtp-transport.ts`, 5 s timeouts), shared with the admin bootstrap.
- `SMTP_USER`/`SMTP_PASSWORD` are optional in every SMTP mode; `SMTP_SECURE` (TLS from the start) and
  `SMTP_REQUIRE_TLS` (nodemailer `requireTLS`: STARTTLS or no connection) are optional (unset = `false`). A login
  with neither set may travel unencrypted, so `MailService.onModuleInit()` logs a warning (`isSmtpLoginExposed()`).
  Requiring TLS is opt-in because an install with a plaintext relay would otherwise stop starting after an upgrade.

**`AUTH_MODE` unset or empty defaults to Mode 2 (`password`)**, rather than failing fast — legacy compatibility for
every install that predates `AUTH_MODE`, which all ran what is now called Mode 2 with no such env var existing at
all. An explicitly-set-but-unrecognized value (e.g. a typo)
still throws at startup — only "not set at all" is treated as "assume Mode 2".

A second env var, `PASSWORD_POLICY` (`any` | `mid` | `long`, default `long`), controls the strength rule applied to every
password set under Mode 2/3 (`applyPasswordPolicy()`, `server/src/auth/utils/password-policy.ts`)
— read directly from `process.env` rather than validated per-call, since the startup validator already guarantees a
valid value. See [Password policy](algorithms/password-policy.md) for the exact per-level thresholds.

### Signup and the session

`POST /api/v1/auth/signup` (`AuthController.signup()`, `server/src/auth/auth.controller.ts`) opens a session
**only in Mode 2 (`password`)**: it calls `req.logIn` with the new user and the client goes straight to `/main`.
In **Mode 3 (`password-confirm`)** signup creates the unconfirmed account, sends the confirmation email and returns
`{ ...profile, email_delivery }`, but opens **no** session (no `validateUser`, no `req.logIn`; `GET /api/v1/auth/me`
stays `401`). The user confirms the email and then logs in. `SignupPage.tsx` shows the "check your email" screen
whenever the response carries `email_delivery`. Covered by the mode-B auth scenarios (`tests/scenarios/auth/`).

## Strict-managed mode (admin-provisioned accounts)

`AUTH_MODE=strict-managed` is email + password login without self sign-up. Covered end to end by scenario
`S-AUTH-11` on stand mode D (`tests/scenarios/auth/s-auth-11.spec.ts`).

- **Routes.** `login`, `forgot-password`, `reset-password`, `change-password` list `'strict-managed'` in
  `@AllowedAuthModes`; `signup`, `confirm-email`, `resend-confirmation` do not (404). `GET /api/v1/auth/config` returns
  `mode: 'strict-managed'`, `passwordResetAvailable: true`, `adminContactEmail` and (all password modes)
  `passwordRequirement` — the active policy rule, worded like the `weak_password` message
  (`passwordRequirement()`, `server/src/auth/utils/password-policy.ts`). The admin pending-registration routes and the
  legacy `POST /api/v1/users/:userId/reset-password-link` 404 in this mode; the two admin provisioning routes exist
  **only** in this mode (see `server-endpoint-map.md` § Admin user provisioning).
- **First admin — bootstrap at startup.** `initializeDatabase({ bootstrapAdmin: true })` (only `main.ts` passes it;
  `migrate.ts` and the contract global setup do not) runs `bootstrapStrictManagedAdmin()`
  (`server/src/database/bootstrap-strict-managed-admin.ts`) as its last step, under the migration advisory lock, when
  `AUTH_MODE === 'strict-managed'`. It runs before `AppModule`'s own validation, so it calls
  `validateModeStrictManaged()` itself. In one transaction on the lock's connection, by the account with
  `ADMIN_CONTACT_EMAIL` (case-insensitive):
  - already `admin` → nothing, **no email**;
  - a non-admin account (e.g. a sign-up from an earlier mode — anyone could have registered that address) → it
    becomes the admin **only through the mailbox**: `role = admin`, `password_hash` and `email_confirmed_at` set
    NULL, outstanding `password_reset_tokens` retired, its `auth_sessions` rows deleted (when the table exists), its
    `api_keys` deleted (a key acts as the account on the hook routes; nothing caches keys yet at this point), a
    warning logged;
  - no account → a password-less admin is inserted.
  The last two then insert a 24 h `set` token and send the set-password email (`bootstrapAdminEmail`,
  `server/src/mail/password-link-emails.ts`) through `createSmtpTransport()`. A failed send (or no `PUBLIC_BASE_URL`)
  rolls everything back and throws
  `Strict-managed bootstrap: the set-password email to <masked> could not be sent (<reason>); AUTH_MODE=strict-managed refuses to start. Fix SMTP and restart.`
  — the next start retries from scratch. So a second start never sends a second email. In cluster mode every worker
  runs it; only the first one under the lock changes anything and sends. `ALLOWED_EMAIL_DOMAINS` does not apply to
  this address; the token and link are never logged (email masked).
- **Password links.** `password_reset_tokens.token` stores `sha256(token)` hex (`hashResetToken()`, migration 0094
  hashed older rows in place), never the link token. `purpose` is `set` (admin-issued: bootstrap, create, resend —
  24 h) or `reset` ("Forgot password?" — 1 h). `PasswordResetTokensService.issueWithCooldown(userId, purpose, ttl)`:
  a `set` link's 60 s cooldown counts only earlier still-working `set` links (not ones a rename retired) and retires every outstanding link; a `reset` link's
  cooldown counts any link and retires only earlier `reset` links, so an anonymous request can neither cancel nor
  hold up an admin-issued link. `AuthService.resetPassword()` runs `check()` (no consume) → mismatch / policy →
  `consume()` (which retires the user's other links), so a typo never burns a link; on success it deletes all the
  user's sessions (`AuthSessionsService.deleteAllSessionsForUser`), in every mode.
- **Forgot-password never reveals an account.** Unknown email, cooldown and success all answer 200
  `{ email_delivery: 'sent' }`, and the email is sent without awaiting it (no SMTP round-trip in the response time).
  A password-less account gets the "set" wording (`setPasswordOnRequestEmail`, link with `purpose=set`, 1 h). In
  strict-managed an import placeholder (`PLACEHOLDER_IMPORT_USER_PASSWORD_HASH`) gets nothing — its address came
  from an uploaded archive, not from an admin.
- **Admin create / resend.** `AdminService.createProvisionedUser()` inserts a password-less user (+ optional
  `team_members` row, `canInvite: false`) in one transaction, then issues a 24 h `set` token and emails
  `setPasswordEmail`; a failed send keeps the account (`email_delivery: 'failed'`). `sendPasswordLink()` re-issues
  for an account with no real password (409 `password_already_set` otherwise; 409 `not_a_provisioned_account` for an
  import placeholder or a stored address that fails `isEmail`). "Password set" =
  `password_hash IS NOT NULL AND password_hash <> PLACEHOLDER_IMPORT_USER_PASSWORD_HASH`, exposed as `passwordSet` on
  every `GET /api/v1/admin/users` row (all modes), with `imported` (placeholder) and `passwordLinkSentAt` (newest still-working `set`
  link — the Users tab counts the resend cooldown down from it, across reloads). Details: `user-account-flows.md`.
- **A proven mailbox is required.** Admin-created and bootstrap accounts start with `email_confirmed_at` NULL; in
  strict-managed `AuthService.resetPassword()` stamps it after a successful consume (the link proves the mailbox), so a
  later switch to `password-confirm` does not lock them out. In strict-managed `LocalStrategy` refuses a correct
  password of an account with `email_confirmed_at` NULL (403 `email_not_verified`) and `SessionSerializer` drops such
  a session — this covers sign-ups left unconfirmed by Mode 3 and accounts from Mode 2. "Forgot password?" verifies
  them. Renaming an account's email (`AdminService.renameUserEmail()`, one transaction holding the user row lock that
  `issueWithCooldown` also takes, and a no-op when the address is unchanged) retires its outstanding reset and
  confirmation links in every mode; in strict-managed it also applies the domain allow-list, clears
  `email_confirmed_at` and `password_hash` (the person sets a password through a link), and refuses a self-rename
  (400 `cannot_rename_self`). `issueWithCooldown(…, expectedEmail)` re-reads the email under the lock and issues
  nothing (`stale`) when a rename got there first, so no link is ever mailed to the old address.
- **No password, no session, no key.** A password-less account cannot log in (`validateUser()` returns early on a
  NULL hash), so it can never reach `SessionAuthGuard`-protected routes such as API-key creation. "Forgot password?"
  works for every account, password-less ones included.
- **Email limiter.** `EmailSendRateLimitService` (`server/src/auth/email-send-rate-limit.service.ts`, provided and
  exported by `AuthModule`): fixed one-hour windows in `email_send_counters`, one upsert per call, so every cluster
  worker shares the budget. `consumeIp(clientIp(req))` (forgot-password, `EMAIL_SEND_LIMIT_PER_IP_PER_HOUR = 20`,
  keyed by `sha256(ip)` — behind `TRUST_PROXY=true` the IP comes from a client header of any length) and
  `consumeAdmin(adminUserId)` (create user / resend link, `EMAIL_SEND_LIMIT_PER_ADMIN_PER_HOUR = 100`) are **no-ops
  unless `AUTH_MODE` is strict-managed**; over the limit they throw 429 + `Retry-After`. Keying admin calls by user id
  keeps an anonymous flood from behind one proxy IP from blocking the admin. Called after the `AuthRateLimitService`
  checks and DTO validation, before any account lookup, so an unknown email costs the same as a known one; about 5 %
  of calls also delete expired windows.
- **Team force-invite.** `TeamsService.sendInvitation()` forces `force = false` in strict-managed, so an invite for an
  unknown email returns the existing 404 `user_not_registered` instead of auto-provisioning an account — only admins
  create accounts. Both `TeamMembersTab.tsx` and `TeamInvitationsTab.tsx` show a refusal instead of the "add them
  anyway" offer (`useNoAccountInvite()`, worded for an admin or a plain member).

## Cognito mode (AWS Cognito OIDC)

`AUTH_MODE=cognito-oauth` signs people in through an AWS Cognito user pool (OIDC authorization code + PKCE), a sibling
of Mode 4 rather than a generic OIDC layer over it (Mode 4 uses MSAL). Code: `server/src/auth/cognito/`. Covered end
to end by scenario `S-AUTH-10` on stand mode E (`tests/scenarios/auth/s-auth-10.spec.ts`), against the in-process mock
OIDC provider `tests/scenarios/helpers/mock-oidc.ts`. User setup: `user-docs/authentication-modes.md` § AWS Cognito.

- **Env.** Required: `COGNITO_ISSUER` (`https://cognito-idp.<region>.amazonaws.com/<pool-id>`), `COGNITO_DOMAIN`
  (hosted UI), `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_REDIRECT_URI`, `COGNITO_LOGOUT_URI`,
  `ADMIN_CONTACT_EMAIL`. Optional: `COGNITO_SCOPES` (default `openid email profile`), `COGNITO_IDENTITY_PROVIDER`
  (sent as `identity_provider`, skips the Cognito chooser; also the button label, else `AWS Cognito`),
  `COGNITO_EMAIL_CLAIM` (default `email`, verified only; rules: [algorithms/cognito-claims.md](algorithms/cognito-claims.md)), `ALLOWED_EMAIL_DOMAINS`. `resolveCognitoSettings()`
  (`cognito-config.ts`) is the single source of every derived URL (authorize, token, discovery, logout) — the Cognito
  twin of `resolveAzureAuthority()`.
- **Routes.** `GET /api/v1/auth/cognito` and `GET /api/v1/auth/cognito/callback` (`cognito.controller.ts`), public,
  `@AllowedAuthModes('cognito-oauth')` (404 elsewhere). The start route signs `state`, `nonce` and the PKCE
  verifier into the `lh_cognito_tx` cookie (`cognito-tx-cookie.ts`: HMAC with the session secret, 10 min, `HttpOnly`,
  `SameSite=Lax`, `Path=/api/v1/auth/cognito`, Secure on Secure requests) and 302s to
  `<COGNITO_DOMAIN>/oauth2/authorize`. It writes **no** `auth_sessions` row and nothing to `req.session` (FR-30: an
  anonymous `/cognito` burst cannot grow the session table). The callback reads and clears the cookie (single use),
  refuses a missing / expired / forged one before any token call, exchanges the code with `client_secret_basic` +
  verifier, verifies the ID token and sets up the session; it never calls userInfo and keeps no Cognito token. Failures
  302 to `/#/login?oauthError=<code>` with `state | token | email | domain | provider | subject | disabled`; only
  `email` and `domain` have their own text on the login page (`OAuthErrorBanner.tsx`), the detail is logged with the
  email masked, and an OAuth `error` value is logged only through the OAuth error-code allow-list
  (`oauthErrorForLog`, `other` otherwise).
- **Provider policy** (`cognito-policy.ts`, FR-34, after the signature checks in `verifiedClaimsForCode`):
  1. `COGNITO_ALLOWED_PROVIDERS` (comma list, case kept): the provider is `identities[].providerName`, or `COGNITO`
     for a token without `identities` (a native pool user); unlisted → `provider` and a `cognito_provider_refused`
     security event. Unset → no check, but `REQUIRE_SECURE_CONFIG=true` refuses to start without it.
  2. `COGNITO_PROVIDER_EMAIL_DOMAINS` (`Provider:domain,…`): an email in a bound domain is accepted only from that
     provider (`provider`).
  3. The email must be printable ASCII (`email`).
  4. The `email` claim is a fallback only with `COGNITO_EMAIL_FALLBACK=true` **and** `email_verified=true` (boolean
     or `"true"`); the default `false` turned off the silent fallback of the first Cognito release.
- **Token checks** (`CognitoAuthService`, `jose@6`): `RS256`, `issuer = COGNITO_ISSUER`, `audience =
  COGNITO_CLIENT_ID`, `clockTolerance: 60`, then `token_use === 'id'` and `nonce` equal to the session value. Discovery
  and the remote JWKS are fetched lazily on the first sign-in and cached per process (`AuthModule` builds every
  service in every mode, and startup must never call Cognito); `jose` refetches the JWKS on an unknown `kid`. `jose@6`
  is ESM-only: the server's base jest config has `transformIgnorePatterns: ["/node_modules/(?!jose/)"]`.
- **Identity** (`cognito-claims.ts`). Email = the `COGNITO_EMAIL_CLAIM` claim (the `email` fallback per the policy
  above), trimmed + lower-cased, must look like an email, else `oauthError=email`; `cognito:username` is never used.
  Then the domain allow-list is checked with the non-throwing `isEmailDomainAllowed()` before any account is created
  or used (`oauthError=domain`, no row created).
- **Subject binding** (`UsersService.findOrBindIdpUser`, FR-11): accounts carry `users.idp_issuer` /
  `users.idp_subject` (unique pair when not null). In order: (1) look up by `iss`+`sub`; (2) else by email — an
  account bound to another subject is refused (`subject`, `cognito_subject_mismatch` event), an unbound one is bound
  now; (3) else a new account is created already bound. A bound user whose email claim changes still signs in by
  subject; the stored email is not rewritten. The bootstrap admin binds the same way on its first sign-in. Recovery
  when the IdP re-creates a user with a new `sub`: `POST /api/v1/admin/users/:id/clear-identity-binding`
  (`idp_binding_cleared`), and the next sign-in binds again. New accounts never get `admin` in this mode (the
  first-user rule stays for Modes 1/4). A disabled account is refused after the binding (`disabled`). Then
  `acceptGrantedInvitations`, as in Mode 4.
- **Display name.** The `COGNITO_NAME_CLAIMS` claims (default `given_name`, `family_name`) joined with `' '` (empty parts dropped), else `name`;
  written to `users.display_name` by `UsersService.updateDisplayName()` when non-empty and different — an empty
  result never clears a stored name. Only this mode writes the column (see [Cross-mode account identity](#cross-mode-account-identity)).
- **First admin — bootstrap at startup.** `initializeDatabase({ bootstrapAdmin: true })` runs
  `bootstrapCognitoAdmin()` (`server/src/database/bootstrap-cognito-admin.ts`) under the migration advisory lock when
  `AUTH_MODE === 'cognito-oauth'`, after calling `validateModeCognito()` itself. It runs the account core shared with
  strict-managed, `ensureContactAdmin()` (`server/src/database/ensure-contact-admin.ts`, inside the caller's
  transaction): admin → `kept`; non-admin → `promoted` (role admin, password and confirmation cleared, outstanding
  password links voided, sessions and API keys deleted, warning logged); none → `inserted` password-less admin. No
  token, no email, no SMTP — the owner just signs in through Cognito. It runs on **every** start.
- **Config responses.** `GET /api/v1/auth/config` adds `cognito: { signInUrl, logoutUrl, providerLabel }` (`logoutUrl`
  = `<COGNITO_DOMAIN>/logout?client_id=…&logout_uri=…`); the client posts `logout` and then navigates there
  (`client/src/viewer/lib/sso-logout.ts`). The admin Auth tab gets `cognito: { issuer, domain, clientId,
  redirectUri, logoutUri, scopes, identityProvider, emailClaim }`. `COGNITO_CLIENT_SECRET` is never returned
  (S-AUTH-07 lists it in `knownSecrets()`).
- **Off in this mode.** Sign-up, confirm/resend, login, forgot/reset/change password, the admin pending-registration
  routes and `reset-password-link` (404, following the strict-managed precedent rather than Azure parity). Team
  force-invite behaves as in Mode 4.
- **Work Hub** accepts the same `COGNITO_*` startup rules (shared rows in `auth-startup-config.json`) and then refuses
  the mode: `AUTH_MODE=cognito-oauth is not supported by Work Hub yet; use one of …`
  (`work-hub/server/src/auth/startup.rs`), as for strict-managed.
- **Accepted risk.** Only the first sign-in of an unbound account (pre-upgrade accounts, the bootstrap admin) is
  matched by email (`security-hardening.md` §11.1); Mode 4 still matches by email on every sign-in. Admin email rename
  is refused in this mode and in Mode 4 (409, FR-12), because it would hand the account to whoever owns the new
  address at the IdP.

## `TRUST_PROXY` — running behind a reverse proxy

`TRUST_PROXY` takes Express's own `trust proxy` values — unset/`false` (off, the default), `true`, a hop count (`1`), or
a comma-separated IP/CIDR list — parsed by
`server/src/common/trust-proxy.ts` (`parseTrustProxy`) and applied in two places:

- `main.ts` — `app.set('trust proxy', <parsed>)`, but only when the parsed value is not `false`.
- `app.module.ts` — when enabled, the session middleware switches to `cookie.secure: 'auto'` +
  `proxy: true`, so the cookie's secure flag is derived per request from `X-Forwarded-Proto`.

**When enabled, `TRUST_PROXY` overrides `COOKIE_SECURE`.** That is deliberate: `release-template/.env.example`
ships `COOKIE_SECURE=false`, so letting an explicit `COOKIE_SECURE` win would make the new flag a no-op for exactly the
TLS-terminating-proxy deployments it exists for. Off (the default), the secure expression stays byte-for-byte what it
always was, so no existing install changes behaviour.

The same flag is what makes `req.ip` report the real client instead of the proxy's socket peer — which is what the
per-IP dimension of the login backoff below depends on, and every `bounded-counter` source key (`clientIp()`: the
failed-key throttle, the request-rate tracker, the anonymous 401/404 counter, the `ip=` of a security event line).

With `TRUST_PROXY` on, `X-Forwarded-Proto` also decides the session cookie's **name**: a Secure request gets
`__Host-loghub.sid` (`Path=/`, no `Domain`), any other `connect.sid` (`common/session-cookie.ts`, FR-35). Both names
share one store; the guard, logout, account deletion and the exception filter read and clear through that module's
constants, and a Secure response that sees an old `connect.sid` clears it. Upgrading an HTTPS install therefore
signs everyone out once. For the public AWS chain the value is a measured hop count, never `true` — see
[deployment-auth-mode.md](deployment-auth-mode.md) § "Public AWS deployment: topology decisions".

## Disabled accounts and admin rename

A session has only the 1 h rolling idle expiry; there is no absolute lifetime (dropped from the 2026-12-04 hardening on
2026-12-05).
- **Disable / enable** (`users.disabled_at`, `users.disabled_by`; `POST /api/v1/admin/users/:id/disable|enable`):
  disabling deletes the user's sessions (`deleteAllSessionsForUser`), drops their keys from the API-key cache on
  every worker of the task (`apiKeyCache.deleteByUserId` + IPC; other tasks via the 60 s TTL re-check of the row),
  and logs `user_disabled`. `deserializeUser` rejects sessions of disabled users; identify and password login
  answer `403 {message: 'account_disabled'}` (a 403 because the client force-logs-out on any 401); the Cognito
  callback redirects with `oauthError=disabled`, the Azure one with its generic `oauthError=1`. Data and keys are kept; enabling restores them. An admin
  cannot disable themselves or the last active admin (409). The "last active admin" check is one method,
  `AdminService.lockWithActiveAdmins`: it locks all active admins in id order, then
  the user, so two concurrent calls cannot remove the last two.
- **Admin email rename** (FR-12, `AdminService.renameUserEmail`): refused with 409 and a reason in `azure-oauth` and
  `cognito-oauth`; in every mode refused for the acting admin's own account and for a new email equal to the acting
  admin's. Every rename deletes the renamed user's sessions and logs `email_renamed`. The M2M API has
  no rename.
- **Password hashing**: Argon2id with the OWASP parameters (m = 19 456 KiB, t = 2, p = 1); a hash made with other
  parameters is re-hashed on the next successful password login. API-key hashes keep their cheap parameters — see
  [server-conventions.md](server-conventions.md) § "Password Hashing Strategy".

## API keys: format 2, failed-key throttle, revocation

- **Format 2** (FR-29, `api-keys/api-key.util.ts`): `<slug(6)>-<partA(26)>-<partB(26)>` from `[a-z0-9]` with
  rejection sampling (134.4 bits per part). `api_keys.format_version` = 2, `part_b_hash` = salted SHA3-256 of partB
  (`part_b_salt`), the existing argon2id hash covers partA. Validation looks up by slug, compares the SHA3 hash in
  constant time, and runs argon2id only on a match, so a half-right key is refused and a guess costs no argon2.
  Anything that is not three parts of those lengths takes the unchanged format-1 path. Format-1 keys are only
  marked "old format" in My API Keys; the UI has no rotate route (dropped 2026-12-05 as redundant with Generate). The
  M2M API has one: it replaces the row, so the key gets a new id, because caches re-check only the row id.
  A server older than format 2 rejects format-2 keys (rollback limit in the release notes).
- **Failed-key throttle** (FR-29, `api-keys/api-key-fail-throttle.ts`): only requests whose key failed validation are
  counted, per source (`bounded-counter`, 10-minute window). Over `API_KEY_FAIL_LIMIT` (default 30) → 429 +
  `Retry-After`; one summary log line per window (`… most from <source> (<n>)`). A valid key is never throttled.
  Failed M2M tokens and failed personal access tokens each use an instance of their own with the same limit, so they
  never block hook keys.
- **Revocation** (FR-16): cache entries expire after `API_KEY_CACHE_TTL_SECONDS` (default 60) and then re-check the
  key row by id (revoked, expiry, owner `disabled_at`) — never with a hash compare. Same-task workers still get the
  immediate IPC invalidation.
- **Before the body** (FR-7): on the ingest and hook-API routes `ApiKeyPrecheckMiddleware` validates the key ahead of
  the inflate and parser middleware; `ApiKeyAuthGuard` reuses its result.

## Brute-force login delay

`LoginBackoffService` (`server/src/auth/login-backoff.service.ts`) is called from
`LocalStrategy.validate()` — which passes `passReqToCallback: true` so it can read
`req.ip ?? req.socket.remoteAddress`. Two dimensions are counted independently, the account (lowercased email) and the
source IP, and the applied delay is `max(account, ip)`:

- 1st failure is free; the 2nd blocks for 1s, the 3rd for 2s, the 4th for 3s, … (`consumedPoints - 1`).
- A blocked attempt returns `429` with `Retry-After` (via `TooManyRequestsException`) **without**
  touching the counters — a rejected request must not extend its own penalty.
- A correct password clears the *account* counter, and does so **before** the Mode 3
  `email_not_confirmed` check: the credential itself was valid, so it is not a failed password attempt.
- A success never clears the *IP* counter — one good login must not wipe the history of an IP that is walking through
  other accounts.

State lives in two `rate-limiter-flexible` `RateLimiterMemory` instances (used purely as a counter + TTL store with a
huge points budget, never as a rejecter, so the schedule stays exactly as specified). It is therefore **per process and
in-memory**: a restart forgives everyone and a multi-worker deployment sees a fraction of the attempts per worker. That
is the accepted trade-off — this is a speed bump, not a lockout. Disabled entirely under `NODE_ENV=test` (the whole e2e
suite shares one app process and one source IP, so the per-IP dimension would otherwise 429 unrelated specs).

## Rate limits on signup / forgot / resend / reset

`AuthRateLimitService` (`server/src/auth/auth-rate-limit.service.ts`) — separate from the login backoff above — limits
the unauthenticated routes that send email or accept a token. It is a plain `RateLimiterMemory` rejecter:

- `AUTH_RATE_LIMIT_POINTS` (default `5`; `0` disables limiting) requests per `AUTH_RATE_LIMIT_WINDOW_SEC`
  (default `900`) per key. Both are read once in the service constructor, so each app instance gets its own limiter;
  a spec overrides them by setting `process.env` before `createTestApp()` (`server/test/helpers/create-app.helper.ts`); the jest global setup sets `AUTH_RATE_LIMIT_POINTS=1000`.
- Keys: `<route>:i:<ip>` and `<route>:a:<lowercased email>`, routes `signup` | `forgot` | `resend` | `reset`
  (`AUTH_RATE_LIMIT_ROUTES`).
- `consumeIp()` throws `TooManyRequestsException` (429 + `Retry-After`); `consumeEmail()` returns `false` and never
  throws.
- **signup**: over either the IP or the email limit → 429. **forgot / resend**: over the IP limit → 429; over the email
  limit → the normal success response with no email sent (no enumeration signal). **reset**: IP limit only.
- Per process, in memory: with N cluster workers the effective limit is about N × the setting (documented as an accepted
  risk in `user-docs/security-hardening.md` §11).
- Unlike the login backoff it is **not** disabled under `NODE_ENV=test`; the contract suite's global setup
  (`server/test/contract/setup/global-setup.ts`) and the scenario stand set `AUTH_RATE_LIMIT_POINTS=1000`, and the dev server used by e2e runs
  with `AUTH_RATE_LIMIT_POINTS=0`.

## Mode 3 email-domain allow-list

`ALLOWED_EMAIL_DOMAINS` (comma-separated) is parsed by `parseAllowedEmailDomains()`
(`server/src/auth/config/allowed-email-domains.ts`): split on `,`, trim + lowercase each element; an empty element, one
containing `@` or internal whitespace, or one not matching `/^[a-z0-9-]+(.[a-z0-9-]+)+$/` throws. `validateMode3`
calls it, so a malformed value stops the server at startup. Unset/empty → `[]` = no restriction.

`AuthService.assertEmailDomainAllowed(email, context)` checks it in **Mode 3 and strict-managed only**, by exact domain
match (subdomains are not implied). `signup()` calls it with `context: 'signup'` before the duplicate-email 409; a
rejection is `400 { error: 'email_domain_not_allowed', message: 'Sign-up is limited to these email domains: a, b' }`;
`SignupPage.tsx` shows `message` in its existing error line. In strict-managed the admin create-user route calls it with
`context: 'admin-create'` (message `This server only accepts these email domains: a, b`, same error code). It never
applies to the bootstrap admin (`ADMIN_CONTACT_EMAIL`). Existing accounts and logins are unaffected.

## Self-service password change

`POST /api/v1/auth/change-password` (Mode 2/3 and strict-managed, `SessionAuthGuard`) — `AuthService.changePassword()`
verifies the current password, applies `applyPasswordPolicy`, then:

- **Signs every other device out.** `AuthSessionsService.deleteOtherSessionsForUser(userId, req.sessionID)`
  deletes the user's `auth_sessions` rows except the caller's own. That table is created by
  `connect-pg-simple`, so it has no Drizzle schema entry and is reached through raw `sql`; the user id is compared **as
  text** (`sess -> 'passport' ->> 'user'`) because `SessionSerializer` stores the bare numeric id and a JS number on the
  right-hand side would raise `operator does not exist: text = integer`. Every method there swallows its errors — by the
  time they run the password change has already committed, so a pruning failure must not turn a successful request into
  a 500.
- **Sends a best-effort notification** (`MailService.sendPasswordChangedEmail`), reported as
  `email_delivery: 'sent' | 'failed' | 'skipped'`. `'skipped'` means `MailService.isConfigured()` was false, so
  nothing was even attempted. `isConfigured()` is per mode: true iff `AUTH_MODE` is `password`,
  `password-confirm` or `strict-managed` **and** `SMTP_HOST` (trimmed) is non-empty — so in practice Mode 2 without
  SMTP (Mode 3 and strict-managed always have a host). None of the three outcomes fails the change.

A wrong current password returns **403**, not 401: the client's `apiFetch()` force-navigates to the login page on any
401, which would eject the user from the dialog mid-change.

## Account deletion

Two routes, one service — `AccountDeletionService.hardDeleteUser(userId, actor)`
(`server/src/users/account-deletion.service.ts`):

- `POST /api/v1/auth/delete-account` — self-service, body `{ confirm: 'delete' }`, then destroys the session and clears
  `connect.sid`.
- `POST /api/v1/admin/users/:id/delete` — admin, body `{ confirmEmail }` which must case-insensitively match the
  **target's** email. An admin cannot delete their own account here (that would leave a live session bound to a deleted
  row) — 400, use the self-service route.

The delete is a single transaction. It takes a `FOR UPDATE` lock on the target row and refuses the **last remaining
admin** (400) inside that transaction, so a concurrent role change cannot slip past the guard. It then removes what the
FK cascades cannot reach — `invitations` (both FKs are `NO ACTION`), teams the user owns (`teams.owner_id` is
`ON DELETE RESTRICT`), and `team_repositories` rows for repo urls no other user still claims — deletes the `users` row
(cascading `api_keys`, `personal_access_tokens` with `pat_usage_hourly`, tokens, `repositories`,
`logs`, `logs_otel`, `team_members`, `upload_queue`, `export_import_jobs`, `repo_config`,
`session_file_stats`, `session_cause_stats`, `user_favorite_sessions`), and finally drops `sessions`
rows left with no `logs` row at all (ids captured before the delete, inside the transaction).
`auth_sessions` pruning runs after the commit, outside the transaction.

There is **no soft-delete and no recovery** — this is a deliberate product decision: all of the user's data goes,
logs included.

## Security event logging

Login success/failure/delay-applied lines come from `LocalStrategy`; signup, email confirmation, forgot-password (token
issued vs. cooldown), reset-password and change-password lines from
`AuthService`; account deletion (deleted id + email, acting user id, `self-service` vs. `admin`) from
`AccountDeletionService`. All of them are structured as `key=value` pairs and carry **emails and user ids only** — never
a password, a password hash, or a reset/confirmation token. Logs land in
`server/logs/app-YYYY-MM-DD.log` (see `.claude/rules/server.md`).

Account and sign-in security events are one warn line each from `logSecurityEvent()`
(`server/src/common/security-event-log.ts`, logger context `SecurityEvents`):
`security event <kind> actor=<id|-> target=<id|-> ip=<ip|-> detail=<json>`, with every email in `detail` masked.
Kinds: `user_disabled`, `user_enabled`, `email_renamed`, `cognito_provider_refused`, `cognito_subject_mismatch`,
`idp_binding_cleared`. Nothing is stored in the DB (the `security_events` table of migration 0101 was dropped by
0102); operators search the app log, e.g. for `security event user_disabled`.

## Per-mode route gating

Every mode-specific route is decorated `@AllowedAuthModes(...modes)` + `@UseGuards(AuthModeGuard, ...)`
(`server/src/auth/guards/auth-mode.guard.ts`) — the guard 404s the route (not 403, to avoid confirming it exists) when
the active `AUTH_MODE` isn't in its allow-list, checked before any credential/session guard runs. Routes with no
`@AllowedAuthModes` (`logout`, `me`, `GET config`) are active in every mode. See `server-endpoint-map.md`
§ Auth flows (summary); the per-route mode list is the `@AllowedAuthModes` decorators themselves.

`GET me` has one further mode-conditional wrinkle even though it carries no `@AllowedAuthModes`:
`AutoIdentifyGuard` (`server/src/auth/guards/auto-identify.guard.ts`) runs ahead of `SessionAuthGuard`
and, in Mode 1 (`none`) only, silently logs an unauthenticated local caller in — picking whichever user is the sole
row in `users`, or `id=1` when there is more than one — instead of letting it 401 (`AuthService.autoIdentifyMode1()`).
"Local" is whatever `isLocalhostRequest()` accepts: `127.0.0.1`/`::1`, plus the container's own private default gateway
when the server runs inside a container (see below). This exists so a local Mode 1 install never needs its session
cookie to survive: identity is re-derived from `users` on every `GET me` rather than remembered. It is a no-op for every
other mode, for non-local requests, and for already-authenticated requests, so it does not widen Mode 1's existing
security model beyond that one address.

The client leans on it: a 401 from any `apiFetch` call runs the handler `main.tsx` installs with
`setUnauthorizedHandler`, which re-asks `GET me` before falling back to the login form, so an
expired Mode 1 session re-identifies silently. The exception is a user who left on purpose:
`logout()` (also behind Mode 1's «Edit email») and `deleteMyAccount()` set `signedOutByUser` in
`client/src/viewer/api.ts`, and while it is set a 401 only clears the user — otherwise a request
still in flight at logout would 401 and the re-ask would log the browser in as user #1. While it is
set `apiFetch` also sends nothing (it throws a local 401): when the logout answer arrives while a page
is mounting, React runs that page's query effects before it can unmount it, and they would go out
without a session. `AuthContext`'s `setUser(user)` clears the flag on every sign-in path (a full
reload resets it too).

## VS Code token (`Authorization: Bearer`)

The VS Code extension on another machine (or against a Log Hub in a sign-in mode) cannot use the
identity hint. It signs in through the browser instead (2026-12-19 vscode-extension FR-12):
`#/vscode/authorize` → `POST /api/v1/vscode/auth/code` (browser session, PKCE challenge, a redirect
that ends on the user's machine) → `POST /api/v1/vscode/auth/token` (verifier) → an `api_keys` row
of **kind `vscode`** (migration 0115). Routes and the code format:
[server-endpoint-map.md](server-endpoint-map.md#routes-with-non-obvious-behaviour).

`VscodeBearerMiddleware` (`server/src/vscode-auth/vscode-bearer.middleware.ts`, global, right after
`IdentifyHintMiddleware`) logs an unauthenticated request in for that request only
(`req.logIn(user, { session: false })`) when `Authorization: Bearer` carries a valid `vscode` key of
an enabled user (`ApiKeysService.validateVscodeToken`: the usual format-2 validation, cache and
FR-16 re-check, then the kind). Every auth mode. Rules:

- A hook key (kind `hook`) is refused: it sits in plain files inside repositories and must never
  open the web UI.
- A refused token counts against the failed-key throttle and stops `AutoIdentifyGuard`'s Mode 1
  fallback (`bearerToken(req) !== null`), as a refused hint does.
- A value that starts with `lhp_` is a personal access token and is skipped here (next section).
- A token cannot mint codes (`POST code` → 403): only a browser session allows a new VS Code. Nor can it create or manage personal access tokens
  (`CookieSessionGuard`, 403 `cookie_session_required`), which would outlive it.
- Revocation is My API Keys (or the extension's Sign out, `DELETE /api-keys/:id` with the token);
  disabling the user ends it within `API_KEY_CACHE_TTL_SECONDS`.
- The embedded frame gets the token by `postMessage` from the extension's page, never in a URL;
  see [vscode-extension.md](vscode-extension.md#remote-sign-in-fr-12).
- Two exchanges of one code racing past the name check: the unique `(user_id, name)` index refuses
  the second insert and `ApiKeysService.create` maps the Postgres unique violation to the same
  conflict, so the loser gets the 400 "already used", not a 500.
- Known limits (security review 2026-12-22, open): the token has no expiry and the user's full
  access (key management and admin routes included); single use rests on the key name, so revoking
  or renaming the token frees the name for the rest of the code's 5 minutes (the verifier is still
  needed); a `vscode` token is also accepted as `x-api-key` by the ingest routes; over plain `http`
  to another machine the token crosses the network in clear.

## Personal access token (`Authorization: Bearer lhp_…`)

A user's read-only token for scripts and agents (`server/src/pat/`). Which routes it can read, the
order of the checks and all error codes: [public-api.md](public-api.md). What matters for
authorization:

- **It acts as its owner** for one request (`session: false`), in every auth mode and from any address,
  also in Mode 1. Ownership, team and role checks are those of the owner's cookie session.
- **Read-only and closed by default.** `PatAccessGuard` lets it reach only GET handlers marked
  `@PatReadable`. No `/api/v1/admin/*` route has the marker, so an admin's token has no admin access.
- **It wins over a cookie** sent with it, so a write never passes on the cookie.
- **Two switches, both off by default:** the server's (`server_settings` key `pat`; `PAT_ENABLED=false`
  overrides it) and the user's (`users.pat_allowed`). Off means refused, not revoked.
- **Lifetime:** the smaller of the admin's maximum (default 365 days) and `PAT_MAX_LIFETIME_DAYS` also
  applies to existing tokens, those without expiry included.
- **The rules of `SessionSerializer` hold:** the token of a disabled owner, or of one who is unproven in
  `strict-managed`, answers 401 `pat_invalid`, like an unknown one.
- **Nothing is cached** except the argon2 result, so every change works from the next request in every
  worker. API keys, by contrast, are cached for `API_KEY_CACHE_TTL_SECONDS`.
- Tokens are managed only with a cookie session: `/api/v1/personal-access-tokens` (own),
  `/api/v1/admin/pat/*` and `PUT /api/v1/admin/users/:id/pat-allowed` (admin).

## M2M token (`X-LogHub-M2M-Token`)

A larger platform manages users, teams, keys, repositories and settings through `/api/m2m/v1`
(`server/src/m2m/`) with one installation-level token. Off unless `M2M_TOKEN_HASHES` is set; works in
every auth mode. Operator guide: `user-docs/m2m-api.md`; integrator guide and API reference:
`m2m/README.md`; log and write rules:
[server-endpoint-map.md](server-endpoint-map.md#routes-with-non-obvious-behaviour).

- **Token** `lhm_<id>-<partA>-<partB>`. The server holds only the hash values, comma-separated; the
  check is that of API-key format 2 (SHA3-256 of part B, then argon2id of part A) in `m2m-token.ts`.
  The startup check (`auth-startup-validation.ts`) refuses a malformed value or a repeated token id;
  the message never contains the value.
- **`M2mAuthMiddleware`** runs before any body parser. Order of the answers: 404
  `m2m_not_configured`; 401 `m2m_token_invalid` or 429 `m2m_throttled`; 403 `m2m_disabled`.
- **Isolation both ways.** `AppModule` excludes `M2M_ROUTES` from session, passport, the identity hint
  and the VS Code bearer, so an M2M request never has `req.user`; the caller is `req.m2m`
  (`{ tokenId, ip }`), required by `M2mCallerGuard`. No other route reads the M2M header.
- **Switch.** `M2mSwitchService` keeps `{ enabled }` in `server_settings` under `m2m` (no row = on) and
  reads it on every call, so it works at once in every worker. Only a cookie-session admin changes it
  (`PUT /api/v1/admin/m2m/enabled`).
- **No acting user.** Services get an empty actor: "not yourself" checks do not apply, all others do.
  `disabled_by` stays NULL, security events have `actor=-`, budget events have `M2M <token id>`.
- **No session data.** M2M answers must not contain sessions, prompts, spend or counts derived from
  them. Keep it so when adding a route.
- **Not like the UI:** linking a repository needs no member data, adding a member needs no invitation,
  and set-password emails have no hourly limit. A member may be added with `acknowledgedAccessMode`;
  see [The disclosure acknowledgement](#the-disclosure-acknowledgement).

## Mode 1 identity hint (`X-LogHub-Identify-As`)

The VS Code extension frames the web UI in a webview, where the session cookie never sticks
(`SameSite=Lax` inside a `vscode-webview:` parent). So in embed mode the SPA names its user on
every request instead: the boot-time `fetch` wrapper in `client/src/viewer/lib/embed-mode.ts`
(active only with `?embed=vscode&as=<email>` in the hash) adds `X-LogHub-Identify-As: <email>`
to every same-origin request. The header name is a registered twin
([twins-and-cross-cutting-rules.md](twins-and-cross-cutting-rules.md)).

`IdentifyHintMiddleware` (`server/src/auth/identify-hint.middleware.ts`) is a global Express
middleware registered in `AppModule.configure` right after session/passport, so it runs before
every guard. It acts only when **all** hold:

- `AUTH_MODE=none`;
- `isLocalhostRequest(req)` — the same gate as `POST /auth/identify` (loopback, the container
  gateway, `AUTH_NONE_TRUSTED_PEERS`);
- the request is not already authenticated (a real session wins);
- the header value is a valid email naming an existing **enabled** user (`findByEmail`,
  `disabledAt === null`).

Then it calls `req.logIn(user, { session: false })`: that one request is authenticated, no session
is written and no cookie is set. It is **find-only**: it never creates a user and never accepts
invitations — the extension calls `POST /api/v1/auth/identify` with the same email before it loads
any frame, which does both.

When the header is present but names no enabled user, the request stays unauthenticated, and
`AutoIdentifyGuard` skips `autoIdentifyMode1()` (`hasIdentifyHint(req)`), so `GET me` answers 401
and a frame can never show user #1's data. The SPA then shows `EmbedSignInFailed` (`could not
sign you in as <email>`), not the identify form. Without the header nothing changes; other modes,
non-local and already authenticated requests ignore it. Scenario: `@S-AUTH-07` steps 2d / 2e.

Related embed pieces on the server: `frame-ancestors 'self' vscode-webview: vscode-file:` (one
constant shared by `security-headers.ts` and the `main.ts` header middleware; `X-Frame-Options:
DENY` stays) and `capabilities: ["vscode-embed-1"]` in `GET /health/version`. The whole contract:
[vscode-extension.md](vscode-extension.md#frames-live-and-the-embed-contract).

## Mode 1 inside a container

Mode 1's only security control is the TCP peer address check in
`server/src/auth/utils/localhost.util.ts` (`isLocalhostRequest()`), used by both
`POST /api/v1/auth/identify` (403 otherwise) and `AutoIdentifyGuard` (no-op otherwise, so `GET me` 401s).
It reads `req.socket.remoteAddress` only and **deliberately ignores `X-Forwarded-For`** — `TRUST_PROXY` makes
Express honour `X-Forwarded-*` for `req.ip`/`req.protocol`, but as a security signal that header stays trivially
spoofable, so this gate never consults it.

Inside a container that check could never pass, which made the released image unusable in its own shipped default mode:
a host connection to a published port (`ports: "127.0.0.1:5003:3000"`) arrives **from the container's default gateway**
(verified `::ffff:172.17.0.1` on a Docker bridge), never from loopback, and port publishing is NAT/userland forwarding,
so no `X-Forwarded-*` header exists to recover the real client from. When the server detects it is
containerized it additionally trusts **exactly one** extra address: its own default gateway — never a subnet, never a
CIDR.

`server/src/auth/utils/container-gateway.util.ts` implements it, as pure functions over an injected `FsProbe`
(so the spec covers cgroup v1 *and* v2, podman, k8s and bare-host inputs without a container):

- **Detection** (`isContainerized()`) — layered, cheapest-first, any single signal is enough:
  - *Tier 1, marker files:* `/.dockerenv`, `/run/.containerenv`, `/run/.toolboxenv`, `/.dockerinit`.
  - *Tier 2, platform env vars:* `KUBERNETES_SERVICE_HOST`, `ECS_CONTAINER_METADATA_URI(_V4)`, `FLY_ALLOC_ID`, `DYNO`,
    `RENDER`, `CODESPACES`, `REMOTE_CONTAINERS`, `DEVCONTAINER`, or `container` ∈ {docker, podman, oci, lxc, crio,
    containerd, systemd-nspawn}.
  - *Tier 3, kernel/namespace introspection:* a runtime name in `/proc/1/cgroup` (**cgroup v1 only** — inside our image
    that file is exactly `0::/`, so this is a fallback, never the primary signal); an `overlay` rootfs in
    `/proc/self/mountinfo`, or an `/etc/hostname`/`/etc/resolv.conf` bind whose source contains `docker/containers`,
    `containerd`, `kubelet/pods` or `containers/storage` (the strong signal for our image); `/proc/1/comm` not being a
    known host init; and `process.pid === 1` last — which is **false in our own image**, since `Dockerfile` starts the app
    with `CLUSTER_MODE=primary`, so PID 1 is the cluster primary and the HTTP workers are its forked children.
  - `/proc/version` is never used for a WSL exclusion: inside a Docker Desktop container the kernel string still reads
    `microsoft-standard-WSL2` (shared WSL kernel), so keying off it would break the primary case.
- **Gateway resolution** (`parseDefaultGatewayIpv4()`) — the `/proc/net/route` row with `Destination == 00000000`,
  its `Gateway` field decoded from little-endian hex (`010011AC` → `172.17.0.1`); lowest `Metric` wins, an on-link
  `00000000` gateway and malformed rows are skipped. IPv6 is out of scope (Docker bridges are IPv4-only by default and
  the peer arrives IPv4-mapped, which the existing `::ffff:` normalization already reduces).
- **Private-range guard** (`isTrustablePrivateIpv4()`) — the resolved gateway is trusted only in `10/8`, `172.16/12`,
  `192.168/16`, `169.254/16`. This is what bounds every possible detection false positive: a bare host wrongly detected
  as containerized but behind a public-IP gateway trusts nothing extra.
- **Memoized** (`getTrustedGateway()`), negative result included — no filesystem access on the request path. It never
  throws: missing/unreadable/malformed `/proc/*` or a non-Linux host degrade to "no gateway trusted", i.e. exactly the
  loopback-only behaviour. Outside a container behaviour is the same, and all other auth modes are unaffected (the util is
  only reachable from Mode 1 code paths).
- **Visible at startup:** under `AUTH_MODE=none` only, and only when a gateway is trusted, `main.ts` logs
  `AUTH_MODE=none: container detected, also trusting default gateway <ip> as a local caller`. Cluster mode prints it
  once per worker, same as the neighbouring `trust proxy enabled` line.

Two caveats to know before relying on this:

- **Port republishing dissolves the boundary.** With Docker's userland `docker-proxy` (the default on Docker Desktop)
  *every* inbound connection appears to come from the gateway. So the `127.0.0.1`-bound publish in
  `docker-compose.yml` — not this check — is the real security boundary in a container: changing `ports:` from
  `127.0.0.1:5003:3000` to `5003:3000` effectively extends Mode 1 to every client that can reach the port. Switch
  `AUTH_MODE` away from `none` before exposing it (as `release-template/INSTALL.md` and `.env.example` warn).
- **`network_mode: host`** detects as containerized and resolves the *LAN router* as the default gateway, so that one
  address becomes trusted. Accepted rather than special-cased: under host networking Mode 1 is already reachable from
  the LAN and loopback works natively, so the delta is one extra trusted address.

**Runtimes where the peer is not the gateway — `AUTH_NONE_TRUSTED_PEERS`.** Rancher Desktop on Windows (seen on
2026-11-25, Docker engine 29 inside its WSL VM) forwards host `127.0.0.1:5003` through its own VM network and iptables
DNAT keeps the source: the peer arrives as `::ffff:192.168.127.1` while the container's gateway is the compose bridge's
`172.19.0.1`, so every identify got 403 and the login page was unusable. Fix, layered:

- `server/src/auth/utils/trusted-peers.util.ts` reads `AUTH_NONE_TRUSTED_PEERS` once per process: exact private IPv4
  addresses, comma/whitespace-separated, anything else rejected (startup warning). `isLocalhostRequest()` accepts them
  after loopback and the gateway. Rules: [local-request-detection](algorithms/local-request-detection.md) part C.
- `GET /api/v1/auth/local-check` (mode `none` only, 404 otherwise) returns `{local, peer}` for the caller. The release
  installers call it from the host right after `docker compose up -d` and, on `local: false`, write the reported peer
  into `.env` and recreate `app` ([release-pipeline](release-pipeline.md) § Install scripts). So "after install it
  works" holds without anyone knowing the runtime's address.
- The identify 403 now carries `error: "not_local"` and a message naming the peer it saw (it is the caller's own
  address, nothing leaks); the exception filter logs it and `LoginPage.tsx` shows it with the fix.

Security delta: the same as the gateway trust — the trusted address is the one host-loopback traffic arrives from, and
the `127.0.0.1`-only publish stays the real boundary. The installer only adds a private IPv4 the app itself reported
for a request the installer made to `127.0.0.1:5003`.

## Azure tenant (Mode 4 is single-tenant only)

- `validateMode4` requires `AZURE_TENANT_ID` to match
  `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`; otherwise it throws
  `AZURE_TENANT_ID must be a tenant GUID; multi-tenant values (common/organizations/consumers/domain) are not supported`.
  When `AZURE_AUTHORITY` is set it must contain that GUID as a path segment (case-insensitive), else
  `AZURE_AUTHORITY must point at tenant <guid>`.
- `resolveAzureAuthority()` (`server/src/auth/azure/azure-authority.ts`) is the single source for the authority URL,
  shared by the MSAL client (`AzureAuthService`) and the public `GET /api/v1/auth/config` response — explicit
  `AZURE_AUTHORITY`, else `https://login.microsoftonline.com/<tenant>/v2.0`.
- The callback (`azure-callback.controller.ts`) rejects an ID token whose `tid` claim is missing or differs from
  `AZURE_TENANT_ID` (case-insensitive) via `fail(detail, 'tenant')`, which redirects to
  `/#/login?oauthError=tenant`; every other failure keeps `oauthError=1`. `LoginPage.tsx` shows "Your organization is
  not allowed on this server" for `tenant`.
- Users are still matched by `email`/`preferred_username` within the tenant — an accepted risk listed in
  `security-hardening.md` §11.

## Email flows (Mode 3 + password-reset)

- `email_confirmation_tokens` (24h TTL) and `password_reset_tokens` (TTL per row: 1 h for forgot-password,
  24 h for strict-managed set-password links — `server/src/auth/password-link-ttl.ts`) back the two token-based flows. Both use an atomic lookup-then-consume pattern (`EmailConfirmationTokensService`/
  `PasswordResetTokensService` — not a shared generic class, since the two tables diverge in column naming:
  `consumed_at` vs. the older `used_at`) and a shared 60s resend/reissue cooldown, so two concurrent requests for the
  same account can't both succeed. `password_reset_tokens.emailed` is true only for a link sent to the account's own
  address: using it stamps `email_confirmed_at` in `password-confirm`, a handed-over link does not. (In
  `strict-managed` every link is emailed, so each one confirms.)
- `MailService` (`server/src/mail/mail.service.ts`) sends both email types via `nodemailer`, driven entirely by
  `SMTP_HOST`/`SMTP_PORT`/`SMTP_SECURE`/`SMTP_REQUIRE_TLS`/`SMTP_USER`/`SMTP_PASSWORD`/`SMTP_FROM` — no code-level defaults. The
  transporter (`nodemailer.Transporter | null`) is built only when `isConfigured()` is true; otherwise it stays
  `null`, so nodemailer's `localhost:587` fallback is never reached, the startup warm-up returns silently and
  `send()` returns `'failed'` without logging (a defensive path — every caller gates on `isConfigured()`). Send failures
  are caught and reported as `email_delivery: 'failed'` in the response body (never thrown) — the account/token action
  itself still succeeds.
- Emailed confirmation/reset links (signup confirm, resend, forgot-password, the admin pending-registration
  resend in `admin-panel.controller.ts` + its duplicate in `admin.service.ts`, and the strict-managed set-password
  links — `buildResetUrl(token, logger, 'set')` in `server/src/auth/password-link-url.ts`, which appends
  `&purpose=set`) are built **only** from
  `PUBLIC_BASE_URL` via `getEmailLinkBaseUrl()` (`server/src/common/public-base-url.ts`) — never from the request's
  `Host` header, which the caller controls (host-header injection into a reset link). `getPublicBaseUrl()` returns
  the env value with trailing `/` stripped; outside production it falls back to `http://localhost:5173`; in
  production with no value it returns `null`, the email is **skipped** and
  `mail: PUBLIC_BASE_URL not set — email link not sent` is logged once per process. Links are hash-prefixed
  (`${baseUrl}/#/confirm-email?token=...`) because the client mounts `createHashRouter`.
- Links returned **in a response body to an authenticated admin** (the admin-generated reset link in
  `admin.controller.ts`, the release download link in `admin-panel.controller.ts`) still use
  `getRequestBaseUrl(req)` (`server/src/common/request-base-url.ts`) — the admin sees the link in their own browser,
  so the request origin is correct there and no email leaves the request context.
- Email addresses written to the server log are masked (`server/src/common/mask-email.ts`).
- **Local dev/testing:** point `SMTP_HOST`/`SMTP_PORT` at a local Mailpit container
  (`docker run -d --name mailpit -p 1025:1025 -p 8025:8025 axllent/mailpit`, web UI at
  `http://localhost:8025`) instead of the real SMTP relay — useful when the relay rejects test sends (e.g. a
  corporate relay answering `550 Administrative prohibition` to sends from a developer machine).

## Admin Panel — Auth tab

`GET /api/v1/admin/auth` shows the active mode's non-secret config; `GET
/api/v1/admin/auth/pending-registrations` (shown for Mode 3 only; 404 in strict-managed) lists unconfirmed signups with per-row Resend/Revoke actions,
sharing the same cooldown as the user-facing resend endpoint.

## Cross-mode account identity

`users.email` (unique) is the stable identity key across all six modes — switching `AUTH_MODE` never requires a data
migration. The one addition is `cognito-oauth`'s binding columns `users.idp_issuer` / `users.idp_subject` (migration
0101; NULL until the account's next Cognito sign-in), which only Cognito sign-in reads and writes. `users.password_hash` is nullable (`NULL` = no local credentials, used by Mode 1/4 and `cognito-oauth`
auto-provisioned accounts); `users.display_name` (nullable `text`, migration 0100) is written only by Cognito sign-in
and returned as `display_name` by `generatePublicProfile` (`/auth/me` etc.) and the admin users list — the client
shows `display_name ?? email`, so every other mode looks unchanged; `AuthService.validateUser()` short-circuits on a null hash rather than crashing. An account created under
Mode 2/3 logs in via Mode 4 OAuth by matching email (case-insensitive); switching back from Mode 4 to Mode 2/3, the
account can regain password access via
`forgot-password`/`reset-password` (not gated on `password_hash` being non-null).

## Team access modes — who may read whose sessions

Everything above decides **who you are**. This section decides **whose data you may read** once you
are authenticated. The two are independent: an app-level `admin` is an *authentication/role* concept,
a team access mode is a *per-team data-sharing contract*, and neither overrides the other.

Each team carries `teams.access_mode` (`transparent` \| `restricted`, Postgres enum `team_access_mode`,
default `restricted` on every creation path). It replaced the old two-state
`teams.allow_member_session_visibility` boolean in migration `0063`. On top of it, `team_members`
carries two independent, stacking role flags granted by the team owner or a manager: `is_manager`
and `is_adlc_trainer`. That gives four roles: **owner**, **manager** (the co-owner), **ADLC trainer**
(the session reader) and **member**.

**Data-visibility flags are evaluated only while the mode is `restricted`.** In a `transparent` team
every member resolves to full team-wide visibility with prompts — bit-identical to the old flag being
on — so no role grant can change what a transparent team exposes. **Management rights depend only on
`is_manager`** and apply in both modes (see "Manager is a co-owner" below).

| caller, in a `restricted` team | sees whose sessions | prompts / raw logs | analytics & reports | manage the team |
|---|---|---|---|---|
| team owner | every acknowledged member | yes | yes | yes |
| manager (co-owner), with or without the trainer flag | every acknowledged member | yes | yes | yes, except acting on the owner |
| ADLC trainer only (session reader) | every acknowledged member | yes | **no** (403) | no |
| plain member | own sessions only | own only | **no** (403) | no |
| non-member reaching in with a `?teamId` | nothing — 404, as for an unknown team or repo (FR-6) | — | — | — |

Before 2026-12-09 a "manager only" row resolved to `team-no-prompts` (sessions and analytics, prompts
masked to `null`) and could not manage the team. That state is gone: no migration was needed, an
existing `is_manager` row simply gets the owner's scope and rights when the new server starts.

### Manager is a co-owner

One server predicate, `RepositoriesService.isTeamOwnerOrManager(teamId, userId)`, and one guard built
on it, `TeamManagerGuard` (`common/guards/team-manager.guard.ts`), replace the former owner-only
checks. A manager can do everything the owner can:

- invite (as can a member with `canInvite`), cancel any pending invitation of the team, toggle
  `canInvite`, and list the team's pending invitations (`GET /teams/:teamId/invitations`);
- add and remove members and grant / revoke the manager and trainer flags, other managers included;
- add, unlink and remove team repositories; rename the team and change its access mode;
- edit team secret patterns, team budgets, retention (`AdminOrTeamOwnerGuard` admits an owner or
  manager of any team), the team repository config (`canEditTeamConfig` / `saveTeamConfig`), the team
  tool-monitor config and `POST :repoId/recompute-all-sessions`;
- export (`GET :repoId/sessions/export-scope`, `POST :repoId/export`) the same session set as the
  owner, and import into the team they co-manage (`resolveOrCreateImportTeam` matches a team where
  the caller is owner or manager);
- see members' disclosure dates (`getMembers()` returns `disclosureAcknowledgedAt` to owner and
  managers) and the secret audit's per-person table.

**Owner-exclusive actions.** Only the owner may delete the team (`DELETE /teams/:teamId`) or transfer
ownership (`POST /teams/:teamId/transfer`); both stay on `TeamOwnerGuard` (a manager gets 403). The
member routes pass the caller to `TeamsService.updateMember` / `removeMember`: a manager who targets
the owner's row (remove, demote, change flags) gets 403, and the owner removing their own row through
`DELETE /teams/:teamId/members/:ownerId` gets 400 "Owner cannot leave the team. Transfer ownership
first.", as `leaveTeam` does.

`harness-viewer-projection.ts`'s `isOwner` is **not** a team-owner check: it means the session owner
(FR-23), so personal harness bodies stay hidden from the team owner and managers alike.

In a `transparent` team every caller sees every member with prompts and full analytics — raw session
logs (`GET :repoId/sessions/:sessionId/logs?teamId=`) and the Raw Logs tab included; the
"raw logs owner-only" rule survives only in the personal view and, by role, in `restricted` teams. With no
`teamId` at all (the personal view) a caller sees only their own sessions, with analytics allowed.

Resolution is centralised in `RepositoriesService.resolveTeamScope(user, teamId)`, which returns the
`TeamScope` object defined in `server/src/logs/team-scope.ts`; `server-endpoint-map.md`'s **Team
access-mode gate** note documents how each route consumes it.

### The disclosure acknowledgement

A member is only visible team-wide once `team_members.disclosure_acknowledged_at` is set — they must
have been shown, and ticked, the modal spelling out who can read their prompts. Until then their
sessions are invisible **even to the team owner, managers and ADLC trainers**, and they are excluded
from the two owner-or-manager export surfaces (`GET :repoId/sessions/export-scope` and the `POST :repoId/export` ZIP).
Accepting an invitation is itself an acknowledgement; the two membership paths with no Accept step
(the `force: true` invite branch and `addMemberIfRealUser()` during an import) leave it `NULL` and are
drained at login via `GET /api/v1/teams/pending-disclosures` +
`POST /api/v1/teams/:teamId/acknowledge-disclosure`. Migration `0063` backfilled every pre-existing
member to their `joined_at`, so moving the whole install to `restricted` did not hide existing members
from their own team owner.

### The transparent lock

`PATCH /api/v1/teams/:teamId` refuses with a **409** when `accessMode: 'transparent'` is set on a team
that has any member besides the owner: those members joined under the restricted privacy promise and
it cannot be revoked afterwards. The reverse direction (`transparent → restricted`) only ever reduces
exposure and is never blocked — which is also why an acknowledgement is recorded once and never
re-asked (no copy-version hash, unlike the consent notice).

### The admin role grants no data access

Since `2026-10-21-private-repo-visibility` the app-level `admin` role only *administers* (users,
retention, system settings, pricing, server operation) and never widens what session data a caller
can read. No access check special-cases `user.role === 'admin'`:

- **Personal route (no `teamId`)** — `RepositoriesService.assertRepoAccess()` admits only the
  `repositories` row owner, whatever their role, even when a team links the same repo URL.
- **Team route (`teamId`)** — team membership plus the team policy (`resolveTeamScope()`), nothing
  else. `TeamAccessGuard` is membership-only; the former `TeamOwnerOrAdminGuard` was deleted and its
  routes (remove member, unlink / remove team repo) use `TeamManagerGuard` (owner or manager).
- `assertRepoOwnerOrTeamOwner()` (export/import; admits the repo owner or an owner or manager of a
  team linking the repo), the session-logs route, `sessions/export-scope` and
  `recompute-all-sessions` have no admin clause; `DELETE /api/v1/sessions/:sessionId` is
  session-owner-only, and `DELETE /api/v1/repositories/:repoId` (remove the repository from
  one's own list) is repository-row-owner-only.
- `GET /api/v1/teams` returns only the caller's own teams, admins included; `getMembers()` returns
  `disclosureAcknowledgedAt` to the team owner and managers only; invitations are owner, manager (or
  `canInvite` member) only.
- An admin who is a team member gets exactly the rights of their team role.

What the admin keeps: the admin panel (aggregates only — counts, tokens, cost), retention routes under
`AdminOrTeamOwnerGuard`, the password-reset link, `DELETE /admin/repos/:id`, and three team-admin
routes that read no session data — `GET /admin/teams/:teamId/members` (identity only),
`POST /admin/teams/:teamId/owner` ("Set new owner", the new owner must be a member) and
`DELETE /admin/team-repos/:teamRepoId` (orphan team link only).

**Privacy boundary.** These rules cover the application's session-data views (UI + API). Debugging
data stays outside them: `GET /admin/upload-queue/:id/file` still returns the staged raw payload and
server / error logs are not scrubbed. The Data Collection Notice discloses both, and that anyone with
direct database access can read everything.

For a raw conversation this means: the session's uploader, a team owner, manager or ADLC trainer for
an acknowledged member's session, and every member of a `transparent` team can read it; a plain
member of a `restricted` team cannot.

## Team visibility and restricted access

The access-mode table above is enforced by one resolved object and three query-side rules. Every
team-scoped read path goes through them; none re-derives visibility on its own.

On top of the access mode a team's repository link can hide sessions by their tags, from every member,
the team owner and the session's owner included. The resolved scope lists such links in
`filteredLinkIds`, and the shared fragment `teamSessionFilterSql` applies both rules at once. See
[team-session-rules.md](team-session-rules.md), also for how to add a team read.

### The two-state scope

`RepositoriesService.resolveTeamScope(user, teamId)` (`server/src/logs/repositories.service.ts`)
returns a `TeamScope` (`server/src/logs/team-scope.ts`) whose `visibility` is one of two states.
The decision itself is the pure `decideTeamScope()` in `team-scope.ts`; `resolveTeamScopes(user, teamIds)`
loads the facts of several teams in one query and uses the same decision:

| `visibility` | who resolves to it | `visibleUserIds` | `analyticsAllowed` |
|---|---|---|---|
| `own-only` | plain member in a `restricted` team (a non-member resolves here too, but every team route refuses it with 404 before data is read); every caller in the personal (no `teamId`) view | `[caller]` | `false` in a team, `true` in the personal view |
| `team-with-prompts` | team owner, manager or ADLC trainer in a `restricted` team; everyone in a `transparent` team | acknowledged members + caller (`restricted`); `null` (`transparent`) | owner/manager: `true`; trainer only: `false`; `transparent`: `true` |

The former third state, `team-no-prompts` (manager without the trainer flag), was removed on
2026-12-09: a manager now resolves to the owner's scope.

- `visibleUserIds: null` means "emit no user predicate at all", so a `transparent` team runs the same
  SQL as an unrestricted query.
- The caller's own id is always in `visibleUserIds`: a caller never loses sight of their own
  sessions, acknowledged or not. Only session rules can hide them, and only in the team's view.
- A missing team row resolves to the restrictive default instead of throwing; authorization itself is
  `assertRepoAccess()` / `TeamAccessGuard`'s job, not the resolver's.
- The two owner-or-manager export surfaces use `resolveExportVisibleUserIds(teamId)` instead, which
  is caller-independent (the routes' own `assertRepoOwnerOrTeamOwner()` / owner-or-manager gate already
  restricts the caller) but still applies the disclosure gate: acknowledged members plus the team owner, or `null` for a `transparent` team.

### Repository matching by URL in team context

`repositories` has one row per `(user_id, repo_url)`, so the same Git repository is a different
`repositories.id` for every member who uploaded to it. In team context a repository is therefore
matched by URL, not by id: `resolveRepoIds(repoId, repoUrl, teamId)` expands the requested repository to
the team's rows for that URL owned by current members (next section). There is no fallback to the requested id any
more: before the 2026-12-04 hardening an empty expansion fell back to `[repoId]`, which let a caller
read a non-member's repository through their own team (SEC-01). `buildSessionListConditions()`
combines that repo condition with the row filter
`logs.user_id IN (visibleUserIds)`, which it adds only when a `teamId` is present and
`visibleUserIds` is not `null`, and with the session rules of the team's link, when it has any.

Without a `teamId` only the requested row is used. The row filter is not applied there either: the
personal view is owner-only (`assertRepoAccess()` admits only the `repositories` row owner), so that
gate is the whole rule.

### Prompt masking and single-session reads

- **Masking happens in the projection, never in a SQL `WHERE`.** `first_prompt IS NOT NULL` is the
  root-session discriminator in many queries, so any per-row hiding of prompt text belongs in the
  projection, never in a filter that would delete whole sessions from a list. Since the
  `team-no-prompts` state was removed (2026-12-09) no team scope masks `first_prompt` any more; the
  remaining read projections (e.g. FR-23 harness bodies below) follow the same rule.
- **List and aggregate routes filter rows; single-session routes 404.** "You see only your own
  sessions" is a filtered list, but a request that names one session has no filtered form.
  `assertSessionVisible(user, scope, sessionRowId)` answers 404 `Session not found` (FR-6; it was a
  403) unless, in a team view, the session tree is linked to one of the team's current-member rows
  **and** the session's uploader is the caller or is in `visibleUserIds`. The session rules are checked
  first, so a hidden session is 404 for its uploader too.
  That also stops an owner, manager or trainer from opening a session of a member who has not acknowledged the
  disclosure.
- **Raw session logs stay owner-only outside the team grants.** The Raw Logs tab and
  `GET .../sessions/:sessionId/logs` answer 404 to everyone except the session's owner and the
  team-wide-with-prompts roles described above (no app-admin exception); a member whose role is
  too low for a route keeps 403.
- **Personal harness bodies are owner-only** (FR-23, `logs/harness-viewer-projection.ts`): for a
  viewer who is not the session owner, the harness snapshot and system context lose the bodies of
  user / plugin / org-synced skills, commands and workflows, untracked project skills and agents,
  untracked rules and `CLAUDE.md` files, and the `command` / `args` / `url` of user-scope MCP servers.
  Names, paths, sizes and hashes stay. It is a read projection over the session view, the parts and
  the export, so sessions uploaded by old hooks are covered and stored data is unchanged.

## Team repository rows (current members only)

Since `2026-12-04-public-deploy-hardening` (FR-1 … FR-4) a team-context read sees a repository row only
when **both** of these hold (`logs/team-member-repos.sql.ts`, `teamMemberRepoRowsSelect`):

1. its URL is linked to the team (`team_repositories`);
2. it is owned by a **current** member (`team_members`) — a member who leaves or is removed stops
   exposing their rows at once, and in a `transparent` team their sessions disappear with them (FR-2).

There is no per-member consent and no session-time window: every current member's whole history on a
linked URL is visible to the team under its access mode. (A per-member consent per link — FR-5 — was
built and then dropped from the task on 2026-12-05; migration 0102 drops its `team_repo_consents`
table.)

- linking needs data: `POST /api/v1/teams/:teamId/repositories` answers 409 unless a current member
  owns a `repositories` row with that normalized URL (FR-3); the repository import is the one approved
  path that links a URL without that check;
- unlinking (both `DELETE` routes) removes only the link, its team-scoped config and budgets (FR-4);
  no user's repositories, sessions or logs are deleted.

Every refusal on these paths is the same 404 as an unknown id (FR-6): a team non-member, a repo outside
the member rows, another user's export/import job, a non-numeric id.
