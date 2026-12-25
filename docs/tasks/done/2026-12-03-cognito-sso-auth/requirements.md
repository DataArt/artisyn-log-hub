---
type: "Task"
title: "Sign-In via AWS Cognito (Artisyn Portal User Pools)"
description: "New AUTH_MODE that signs users in through an AWS Cognito user pool (OIDC authorization code, confidential client), first target the Artisyn Portal pools federated to DataArt Entra ID."
---

# 2026-12-03: Sign-In via AWS Cognito (Artisyn Portal User Pools)

**Status:** done
**Archived:** 2026-12-25
**Priority:** medium
**Type:** feature
**Module(s):** server | client | release-template
**Owner:** denis.tsyplakov
**Created:** 2026-12-03
**Tracker:** GH-192 https://github.com/DataArt/artisyn-log-hub/issues/192

## Description

Log Hub sign-in via the Artisyn Portal AWS Cognito user pools (a new auth mode, e.g.
`AUTH_MODE=cognito-oauth`, generic OIDC authorization-code flow with a confidential client).

What the Portal team gave us (2026-12-02; concrete pool ids, account ids and hosts are kept in the
maintainer's local notes, not in the repo):

- Two pools: **Prod** and **lower** (serves Portal dev/demo — test against it first). Both in
  `us-east-1`, each with a Cognito hosted-UI domain (`<prefix>.auth.us-east-1.amazoncognito.com`).
- Issuer `https://cognito-idp.<region>.amazonaws.com/<pool id>`, standard discovery document and
  JWKS under it; authorize / token / userInfo / revoke under `<hosted UI>/oauth2/*`, logout at
  `<hosted UI>/logout`.
- Authorization code flow, confidential client (`client_secret_basic` or `client_secret_post`),
  PKCE S256 supported. Scopes `openid email profile`. ID token RS256.
- Federated only: no local users, no self sign-up. One identity provider, `DataArt` (Entra ID,
  OIDC); `identity_provider=DataArt` on the authorize request skips the provider chooser.
- ID token claims: `custom:user.mail` (email; fall back to `email` when absent),
  `custom:user.givenname`, `custom:user.surname`, `custom:user.idp` (home IdP of a B2B guest),
  `cognito:username` (provider + Entra subject — **not** the email, never use it as identity),
  `aud` = our app client id.

What the Portal team needs from us: exact Prod callback and sign-out URLs, test callback and
sign-out URLs (dev host and a localhost pair), and a secret-delivery channel (a secret store, not
chat or a repository).

Open on the Portal side: the Log Hub app client does not exist yet on either pool (own client id and
secret, created by a Terraform change in the Portal repo once our URLs are known); a second client
on the Prod pool needs the pool owner's approval; client-tenant SSO users (per-engagement providers
the Portal attaches to its own client) will not be able to sign in to Log Hub at first — only the
`DataArt` provider.

**Development without the Portal pools.** Until the Portal creates our client, the flow is proven
by a PoC on a self-created Cognito pool (`docs/pocs/2026-12-03-1359-cognito-oidc/`, FR9) and, in
scenarios, by a local mock OIDC provider issuing tokens with the same claims, because scenarios must
run offline and cannot depend on AWS. The first run against the Portal's federated pool is AC9.

## Functional Requirements

- FR1: New `AUTH_MODE` value `cognito-oauth` — sign-in via an OIDC
  authorization-code flow against a configured Cognito user pool, confidential client, with PKCE
  S256 and `state`/`nonce`.
- FR2: Config via env vars (`COGNITO_ISSUER`,
  `COGNITO_DOMAIN`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_REDIRECT_URI`,
  `COGNITO_LOGOUT_URI`, `COGNITO_SCOPES` default `openid email profile`,
  `COGNITO_IDENTITY_PROVIDER` optional, e.g. `DataArt`, `COGNITO_EMAIL_CLAIM` default
  `custom:user.mail`). Fail-fast startup validation for the mode, like Mode 4: required variables
  present, `COGNITO_ISSUER` / `COGNITO_DOMAIN` / redirect and logout URIs absolute URLs (`https`, or
  `http` only for `localhost` / `127.0.0.1`).
- FR3: When `COGNITO_IDENTITY_PROVIDER` is set, the authorize request carries
  `identity_provider=<value>` so the user goes straight to the provider.
- FR4: The callback validates the ID token: signature against the pool JWKS (RS256), `iss` equals
  the configured issuer, `aud` equals our client id, `token_use=id`, expiry, `nonce`.
- FR5: Identity key is the email from the `COGNITO_EMAIL_CLAIM` claim (default
  `custom:user.mail`), falling back to `email`; lower-cased and matched case-insensitively against
  existing users (same rule as Mode 4), auto-provisioned on first sign-in, granted invitations
  accepted (as Mode 4). Display name from `custom:user.givenname` + `custom:user.surname` (fallback
  `name`) is stored on the user (new nullable `users.display_name`), refreshed on every sign-in in
  this mode when the claims give a non-empty value, and shown in the user menu and the Admin → Users
  table, with the email as the fallback when it is empty. `cognito:username` is never used as identity. No email → sign-in refused with a clear error.
- FR6: Logout ends the Log Hub session (`POST /api/v1/auth/logout`, unchanged `204`) and the client
  then navigates to Cognito `<COGNITO_DOMAIN>/logout?client_id=…&logout_uri=…`, which lands on the
  configured sign-out URL.
- FR7: `GET /api/v1/auth/config` reports the new mode with its non-secret config; the login page
  shows a "Sign in with …" button for it; the admin Auth tab shows the mode.
- FR8: The release install kit (`release-template/docker-compose.yml`, `.env.example`) and
  `server/.env.example` document the new variables; user docs (`user-docs/`) describe setting the
  mode up, including which callback and sign-out URLs to register on the Cognito app client.
- FR9: A PoC (`poc` skill) proves the flow against a real Cognito pool before the Portal client
  exists; every AWS resource it creates is listed in its README with the command that deletes it.
- FR10: Email-domain allow-list: the mode honours `ALLOWED_EMAIL_DOMAINS` (same variable, parser
  and syntax as Mode 3; unset or empty = no restriction). It is checked on every sign-in in this
  mode, before auto-provisioning: an email whose domain is not listed is refused, whether or not the
  user already exists, and the login page shows a clear "domain not allowed" error.
- FR11: First admin comes strictly from `ADMIN_CONTACT_EMAIL`, required in this mode (startup
  refuses without it, or when `ALLOWED_EMAIL_DOMAINS` is set and does not cover its domain). At
  startup, under the migration lock, as the strict-managed bootstrap does (no email sent): an account
  with that email (case-insensitive) that is already `admin` is left alone; a non-admin account is
  promoted to `admin` and its sessions and API keys are deleted (anyone could have registered that
  address in an earlier mode); no account → a password-less `admin` account is inserted, which the
  owner then enters through Cognito. No other path makes anyone admin automatically in this mode —
  every SSO auto-provisioned account gets the `user` role; further admins are appointed by an admin
  in the UI as today.

## Non-Functional Requirements

- Backward compatibility: existing five modes and their env vars are untouched; installs that do
  not set the new mode see no change.
- Offline first: no runtime dependency besides the configured Cognito pool itself; in-app help for
  the mode ships with the product.
- No secret in the repo, logs, `GET /api/v1/auth/config` or the admin UI.
- Not Portal-specific: works with any Cognito pool (local users or federated) — the `custom:user.*`
  claims are read when present, standard claims otherwise.

## Acceptance Criteria

- [ ] AC1 (FR1, FR4): against the mock OIDC provider, a scenario signs a user in through the new
      mode; tampered signature, wrong `aud`, wrong `iss`, expired token and wrong `nonce` are each
      refused.
- [ ] AC2 (FR2): the server refuses to start in the new mode with any required variable missing,
      with a message naming it.
- [ ] AC3 (FR3): with `COGNITO_IDENTITY_PROVIDER=DataArt` the authorize redirect URL contains
      `identity_provider=DataArt`; without it, it does not.
- [ ] AC4 (FR5): a token whose `custom:user.mail` differs in case from an existing user's email logs
      in as that user; a token without `custom:user.mail` uses `email`; a token with neither is
      refused; `cognito:username` never appears as a user's email; the display name comes from
      `custom:user.givenname` + `custom:user.surname`, falls back to `name`, a token without either
      keeps the stored name, and the user menu shows it.
- [ ] AC5 (FR6): after logout the browser lands on the pool's `/logout` with our `client_id` and
      `logout_uri`, and `GET /api/v1/auth/me` is `401` afterwards.
- [ ] AC6 (FR7): `GET /api/v1/auth/config` returns the mode and non-secret config only (no client
      secret); the login page shows the SSO button.
- [ ] AC7 (FR8): release kit and `server/.env.example` list the new variables; the in-app help has
      the setup page.
- [x] AC8 (FR9): the PoC README records the result against a real Cognito pool, and the AWS
      resources it created are deleted.
- [ ] AC9: sign-in through the Portal lower pool works once the Portal team has created our client
      (manual check, recorded in Notes; not a blocker for closing the task).
- [ ] AC10: in every other `AUTH_MODE` the new routes answer as other mode-gated routes do
      (`@AllowedAuthModes`), and existing modes behave unchanged.
- [ ] AC11 (FR10): with `ALLOWED_EMAIL_DOMAINS` set, a token whose email domain is listed signs in;
      an unlisted domain is refused for both a new and an existing user, and no user row is
      created; with it unset, any domain signs in.
- [ ] AC12 (FR11): the server refuses to start in this mode without `ADMIN_CONTACT_EMAIL`, or with
      one outside `ALLOWED_EMAIL_DOMAINS`; on the stand, signing in through the mock provider as
      `ADMIN_CONTACT_EMAIL` gives an `admin` session, any other first sign-in gives `user`; a
      pre-existing non-admin account with that email is promoted and loses its API keys.

## Common sense considerations

- Routes: `GET /api/v1/auth/cognito` starts the flow, `GET /api/v1/auth/cognito/callback` is the
  callback (a new path; Mode 4's legacy `/api/auth/callback` stays Azure-only); both gated by
  `@AllowedAuthModes`.
- Callback URL to register: `<base>/api/v1/auth/cognito/callback`; sign-out URL: `<base>/` (no
  fragment; the app shows the login page to an unauthenticated visitor).
- `state`, `nonce` and PKCE verifier live in the server session, deleted on first callback use, as
  in Mode 4.
- Callback failures redirect to `/#/login?oauthError=<coarse code>`; detail goes only to the
  server log, as in Mode 4.
- After sign-in the user always lands on `/` (no `returnTo`, so no open redirect).
- Tokens are used only to establish the Log Hub session and are then discarded; no refresh token
  is stored; Log Hub session lifetime is the existing one.
- Identity is read from the ID token only (userInfo is not called; PoC: its `email_verified` is a
  string).
- `custom:user.idp` is neither stored nor shown in this task.
- Discovery document and JWKS are fetched lazily on first sign-in and cached; JWKS is refetched on
  an unknown `kid`. Startup never calls Cognito, so an unreachable pool does not stop the server.
- Allowed ID-token algorithm is pinned to RS256; clock-skew tolerance 60 s.
- Library: `jose` for JWKS and ID-token verification; the authorize / token requests use Node
  `fetch` (as in the PoC); no `openid-client`, no AWS SDK.
- `GET /api/v1/auth/config` in the new mode returns `{ mode, cognito: { signInUrl, logoutUrl,
  providerLabel } }`; `logoutUrl` is built on the server from the non-secret config.
- The first-admin bootstrap reuses `bootstrapStrictManagedAdmin()`'s account logic
  (`server/src/database/bootstrap-strict-managed-admin.ts`) without its set-password email and SMTP
  requirement; SMTP is not required in this mode.
- The hook is unaffected: it authenticates with API keys, which the user creates in the UI after
  sign-in.
- Startup-validation rules get rows in `docs/algorithm-examples/auth-startup-config.json`
  (algorithm doc `auth-startup-config.md`).
- New routes get rows in `server/test/contract/registry/f03-auth-modes.ts`; the per-mode route
  table in `tests/scenarios/auth/s-auth-07.spec.ts` gets the new routes.
- Scenarios: a new stand mode `e` (`AUTH_MODE=cognito-oauth`) in `tests/scenarios/modes.ts` with a
  `scenarios-e` check in `repo-health-checks.json` (and the CLAUDE.md table); the mock OIDC
  provider is a small Node server under `tests/scenarios/helpers/` started by the stand (no extra
  container, works offline), able to issue tampered / wrong-`aud` / wrong-`iss` / expired /
  wrong-`nonce` tokens for AC1.
- KB: `authorization-and-authentificaiton.md` and `deployment-auth-mode.md` describe the new mode;
  user docs extend `authentication-modes.md` and `server-configuration.md`.

- Mode name is `cognito-oauth`; env var prefix `COGNITO_*`.
- The client secret reaches Log Hub only through the `COGNITO_CLIENT_SECRET` env var (like
  `AZURE_CLIENT_SECRET`); it is never written to the repo, logs or any API response.

- Target installs: the Log Hub deployments DevOps is setting up on AWS (Prod and test). Their
  callback / sign-out URLs go to the Portal team once DevOps gives the base URLs; this is a hand-off
  step outside the code and does not block planning or implementation.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

**2026-12-03:** PoC done against a real Cognito pool (resources deleted) — results and environment
constraints in [notes.md](notes.md) and the [PoC README](../../../pocs/2026-12-03-1359-cognito-oidc/README.md).

**2026-12-03 (planning):** [PoC jose-cjs-jest](../../../pocs/2026-12-03-1428-jose-cjs-jest/README.md) —
ESM-only `jose@6` fails under the server's ts-jest config (the contract suite loads `AppModule`) but
passes with `transformIgnorePatterns: ["/node_modules/(?!jose/)"]`; the ncc bundle works as is.

**2026-12-03 (implementation):** [Real-AWS acceptance run](../../../pocs/2026-12-03-1545-cognito-real-aws-e2e/README.md) —
the implemented mode, on the built scenario stand against a throwaway real Cognito pool and its
hosted UI, passed 23/23 checks (sign-in, authorize parameters, email claim + fallback, display name,
bootstrap admin, domain refusal, `/logout` round trip, no secret or token in the log); the pool was
deleted afterwards. AC9 (the Portal's federated lower pool) is still open.
