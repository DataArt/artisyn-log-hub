---
type: "PoC"
title: "Cognito OIDC sign-in PoC"
description: "Authorization code + PKCE + nonce against a real throwaway Cognito user pool: token shape, ID token checks, userInfo, /logout round trip, callback matching, custom attribute naming."
tags: ["poc", "cognito", "oidc", "auth"]
generated:
  by: "claude-opus-5-5"
  at: "2026-12-03T10:05:00Z"
---

# Cognito OIDC sign-in PoC

Task: [2026-12-03-cognito-sso-auth](../../tasks/todo/2026-12-03-cognito-sso-auth/requirements.md)

## Question

Before the Portal team creates a Log Hub app client on their pools, does a plain OIDC relying party
(Node built-ins only, no SDK) work against a real Cognito user pool: hosted-UI authorize, confidential
token exchange, ID token verification against the pool JWKS (`iss`, `aud`, `token_use`, `nonce`),
userInfo, the `/logout` round trip? And what do the `custom:*` claims look like?

## Files

- `provision.js` — creates one throwaway pool `loghub-poc-<random>` tagged
  `created-by=loghub-cognito-oidc-poc`, its hosted-UI domain, a confidential app client
  (code flow, `openid email profile`, callback `http://localhost:5199/callback`, sign-out
  `http://localhost:5199/logged-out`) and one test user. Writes every created id to `state.json`
  right after its create call and the client secret + test user to `.env` (both gitignored).
- `login.js` — local relying party on `127.0.0.1:5199`: `/` redirects to authorize (PKCE S256,
  `state`, `nonce`, optional `identity_provider`), `/callback` exchanges the code with
  `client_secret_basic`, verifies the ID token and runs negative checks, `/logout` goes to Cognito
  `/logout`.
- `teardown.js` — deletes only the pool recorded in `state.json`, after checking its name prefix,
  tag and domain; takes no ids from the command line.
- `aws-cli.js` — shared helper (AWS CLI via `execFileSync`, profile `loghub-poc` by default,
  override with `AWS_POC_PROFILE` / `AWS_POC_REGION`).

## How to run

Needs AWS CLI v2 signed in to an account where creating a Cognito user pool is allowed
(`aws login --profile loghub-poc --region us-east-1`).

```
node provision.js
node login.js          # then open http://localhost:5199/ and sign in with POC_USER / POC_PASSWORD from .env
node teardown.js       # always run it when done
```

## Result (2026-12-03)

Run against a throwaway pool, then deleted with `teardown.js` (verified with `list-user-pools`).

- **The flow works with built-ins only.** Authorize → hosted-UI login → callback → token exchange
  (`client_secret_basic` + PKCE verifier) returned `access_token`, `id_token`, `refresh_token`,
  `expires_in`, `token_type`. The discovery document lists `end_session_endpoint` =
  `<hosted UI>/logout`. A port of this into the server needs no Cognito SDK — either a generic
  OIDC library or this much code.
- **ID token checks:** header `alg: RS256` with a `kid` found in the pool JWKS; the valid token passed;
  a token with a modified payload failed (`bad signature`); a wrong expected `aud`, `iss` or `nonce`
  was each refused. Claims present: `iss`, `aud` (= client id), `token_use: "id"`, `nonce` (echoed
  back), `email`, `email_verified` (boolean), `cognito:username` (a UUID, not the email — confirms
  "never use it as identity"), `custom:*`, `amr`, `acr`, `auth_time`, `exp`, `iat`, `jti`.
- **userInfo** returns the same attributes, but `email_verified` there is the **string** `"true"`.
  Read identity from the verified ID token, not from userInfo.
- **Custom claim case is kept as stored** (`POC.User...@Example.com`), so the email must be
  lower-cased before matching users.
- **Dots in custom attribute names are refused** on a new pool, by both `CreateUserPool` and
  `AddCustomAttributes` ("nameChar is `$` / `-` / `_` / DIGIT / ALPHA"). The PoC therefore used
  `custom:user_mail`. The Portal pools do have `custom:user.mail` etc. (seen read-only in their
  schema), so for us the claim name is just a string key, but the code must read the configured
  name (`custom:user.mail` for the Portal) and must not assume it can be recreated on another pool.
  Make the email claim name configurable, defaulting to `custom:user.mail` → `email`.
- **Logout:** `<hosted UI>/logout?client_id=…&logout_uri=…` redirected to the registered sign-out
  URL, and the next authorize showed the login form again (the Cognito session cookie was cleared).
- **Callback matching:** an unregistered path (`/cb`) is rejected with `error=redirect_mismatch`
  (HTTP 400) before the login form; a trailing `/` on the registered URL was let through to the
  login form. Register exact URLs anyway.
- **`http://localhost` callbacks work**, so a Log Hub running on a developer machine can sign in
  through a real pool — no hosting in AWS needed for development or for the first run against the
  Portal lower pool.
- Not covered here: federation through the `DataArt` (Entra ID) provider and the
  `identity_provider=DataArt` shortcut — this pool had local users only. That is AC9 of the task,
  checked on the Portal lower pool once our client exists there.
