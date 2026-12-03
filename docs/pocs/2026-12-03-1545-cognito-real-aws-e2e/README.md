---
type: "PoC"
title: "Cognito sign-in: real-AWS acceptance run"
description: "Runs the implemented AUTH_MODE=cognito-oauth on the built scenario stand against a throwaway real Cognito user pool and drives the real hosted UI: sign-in, claims, roles, bootstrap admin, domain refusal, logout."
tags: ["poc", "cognito", "oidc", "auth", "acceptance"]
generated:
  by: "claude-opus-5-5"
  at: "2026-12-03T16:00:00Z"
---

# Cognito sign-in: real-AWS acceptance run

Task: [2026-12-03-cognito-sso-auth](../../tasks/todo/2026-12-03-cognito-sso-auth/requirements.md)

## Question

The scenarios (S-AUTH-10, stand mode `e`) check the mode against an offline mock OIDC provider.
Does the implemented server + client also work end to end against a **real** Cognito user pool and
its hosted UI — authorize parameters, token exchange, ID-token checks against the real JWKS, the
configured email claim, display name, bootstrap admin, domain allow-list and the `/logout` round
trip?

## Files

- `provision.js` — creates one throwaway pool `loghub-e2e-<random>` tagged
  `created-by=loghub-cognito-real-aws-e2e`, its hosted-UI domain, a confidential client (code flow,
  `openid email profile`, callback `http://localhost:<port>/api/v1/auth/cognito/callback`, sign-out
  `http://localhost:<port>/`) and three users: `admin` (becomes `ADMIN_CONTACT_EMAIL`), `user`
  (mixed-case `custom:user_mail` + `name`) and `outsider` (domain outside
  `ALLOWED_EMAIL_DOMAINS`). Writes every created id to `state.json` right after its create call and
  the client secret + passwords to `.env` (both gitignored).
- `run.mjs` — starts the **built scenario stand** (`tmp/scenarios/stand/index.js`) on
  `http://localhost:<port>` in a fresh `scn_e_*` schema with `AUTH_MODE=cognito-oauth` pointed at the
  pool (`COGNITO_EMAIL_CLAIM=custom:user_mail`, `COGNITO_IDENTITY_PROVIDER=COGNITO`,
  `ALLOWED_EMAIL_DOMAINS=example.com`), drives the real hosted UI with Playwright and prints one
  PASS/FAIL line per check. Kills the stand and drops the schema in `finally`.
- `teardown.js` — drops a leftover stand schema (if `run.mjs` crashed) and deletes only the pool
  recorded in `state.json`, after checking its id, name prefix, tag and domain.
- `aws-cli.js` — shared helper (AWS CLI, profile `loghub-poc`, override with `AWS_POC_PROFILE` /
  `AWS_POC_REGION`).

## How to run

Needs AWS CLI v2 signed in to an account where creating a Cognito user pool is allowed
(`aws sso login --profile loghub-poc`), Postgres (`docker compose -f tests/scenarios/docker-compose.yml up -d`)
and a built stand (`node scripts/scenarios/build-stand.mjs` from the repo root, or any
`npm run test:scenarios` run).

```
node provision.js
node run.mjs
node teardown.js       # always run it when done
```

## Result

Run on 2026-12-03 against a throwaway pool in `us-east-1`, then deleted with `teardown.js`
(verified: `list-user-pools` before/after differs only by that pool, the hosted-UI domain is
released, no `scn_*` schema and no stand process left).

**23/23 checks passed.** The mode works end to end against real Cognito with no code changes:

- Startup validation accepted the real `https` issuer/domain and the `http://localhost` callback;
  the bootstrap inserted `ADMIN_CONTACT_EMAIL` as a password-less `admin`.
- `GET /api/v1/auth/config` returned the `cognito` block (`signInUrl`, `logoutUrl` =
  `<domain>/logout?client_id=…&logout_uri=…`, `providerLabel`) without the client secret; the admin
  auth config likewise.
- The authorize request carried `code_challenge_method=S256`, `state`, `nonce`,
  `scope=openid email profile` and `identity_provider=COGNITO`; the real hosted UI accepted it.
- Token exchange and ID-token verification against the real JWKS succeeded: `/auth/me` 200, email
  taken from `COGNITO_EMAIL_CLAIM` (`custom:user_mail`, stored mixed-case in the pool) and
  lower-cased, role `user`, `display_name` from the `name` claim, shown in the user menu;
  `cognito:username` (a UUID) never stored.
- The bootstrap admin signed in through the `email` fallback (no custom claim) and stayed `admin`,
  with `display_name` null.
- A user whose domain is outside `ALLOWED_EMAIL_DOMAINS` came back with `oauthError=domain`, saw the
  domain banner, and no `users` row was created.
- The user-menu "Log out" went through the real Cognito `/logout` back to Log Hub; `/auth/me` was
  401 afterwards and the next sign-in asked for the password again (Cognito session cleared).
- The stand log held neither the client secret nor any JWT.

Harness lessons (not product defects): the first sign-in shows the Data Collection Notice, which
the script accepts; Cognito `/logout` answers with a 302, so it is seen as a navigation request,
not a committed frame navigation. The pool cannot hold dotted custom attributes
(`custom:user.givenname`), so the given-name + surname path was covered by S-AUTH-10 only; here the
`name` fallback was used. Federation (`identity_provider=DataArt`) stays AC9, on the Portal lower pool.
