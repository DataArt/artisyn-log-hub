---
type: "Reference"
title: "Deployment Auth Mode — running a shared instance on azure-oauth"
description: "Why a shared deployment that uses AUTH_MODE=azure-oauth (Mode 4) or cognito-oauth must not fall back to another mode, how the AZURE_* / COGNITO_* variables reach the container, the public AWS deployment topology decisions (one task, local storage, measured TRUST_PROXY) with a link to the must-have settings, how to verify the live mode, and the gitignored local SSO reference folder."
tags:
  - auth
  - azure
  - cognito
  - deployment
generated: { by: "claude-code", at: "2026-12-04T20:00:00+04:00" }
---

# Deployment Auth Mode — running a shared instance on `azure-oauth`

A shared, network-reachable deployment that signs users in with Azure Entra ID runs
`AUTH_MODE=azure-oauth` (Mode 4). How the Azure app registration, hosts and CI pipeline of a given
installation are set up is outside this repo; this article covers only what the app itself requires.
Local development may run any mode (see `authorization-and-authentificaiton.md`).

## Never switch a deployed instance to another mode to work around a login failure

A broken Azure sign-in is an Azure-side or config-side problem. Switching the instance to another
mode is not a smaller fix — it is a different product, and it does not actually restore access:

- **Mode 2/3 (`password`, `password-confirm`) can't let existing users in.**
  `users.password_hash` is `NULL` for every account auto-provisioned by an Azure login
  (`users.service.ts` → `create(email, null, role)`), so those users have no credentials to log in
  with. Recovery would require `forgot-password`, which needs SMTP; `docker-compose.prod.yml` sets no
  SMTP variables (Mode 4 never sends email), so the reset mail would not be delivered. In Mode 2
  SMTP is optional, and without `SMTP_HOST` password reset is simply unavailable ("Forgot password?"
  is disabled, `forgot-password` answers `email_delivery: 'failed'` and issues no token). Mode 3
  additionally refuses to start without `ADMIN_CONTACT_EMAIL`/`SMTP_HOST`/`SMTP_PORT`/`SMTP_FROM`,
  and also when the relay cannot be reached at startup (`MailService.onModuleInit()` throws
  `SMTP relay <host>:<port> is unreachable; ...`, the process exits and the cluster crash budget
  stops the instance).
- **`strict-managed` can't let existing users in either.** Its login is the same email + password
  check, so password-less Azure accounts still cannot sign in until each one gets a link. It also
  refuses to start without `PUBLIC_BASE_URL`/`ADMIN_CONTACT_EMAIL`/`SMTP_HOST`/`SMTP_PORT`/
  `SMTP_FROM` or with an unreachable relay, and on first start it emails a set-password link to
  `ADMIN_CONTACT_EMAIL` (or aborts startup when that send fails).
- **Mode 1 (`none`) is unusable on any remote host.** `POST /api/v1/auth/identify` is gated to
  `127.0.0.1`/`::1` via `isLocalhostRequest()` (`server/src/auth/utils/localhost.util.ts`) and 403s
  every non-local caller — and if it *weren't* gated, it would mean anyone could sign in as anyone.

`users.email` is the identity key in every mode, so switching modes never needs a data migration —
which makes switching look cheap. It isn't; see above.

The same holds for an instance on `AUTH_MODE=cognito-oauth`: its auto-provisioned accounts are
password-less too, and switching it to Mode 4 would let in whoever owns those emails in Entra ID.
Fix a Cognito sign-in failure in the user pool / app client or in the `COGNITO_*` config.

## Public AWS deployment: topology decisions

The internet-facing shared instance (task `2026-12-04-public-deploy-hardening`, FR-17 / FR-26 /
FR-27) is CloudFront + WAF → API Gateway HTTP API → VPC Link → internal ALB → ECS Fargate → RDS,
signing in with `AUTH_MODE=cognito-oauth`. The full must-have settings list, with the reason for
each item, ships as product documentation: `user-docs/security-hardening.md` §12 "Public
deployment on AWS: must-have settings" (in-app help page "Security hardening"). Run it with
`REQUIRE_SECURE_CONFIG=true` (rules: [algorithms/secure-config-gate.md](algorithms/secure-config-gate.md)).

Decisions recorded for that deployment:

| Decision | Value | Why |
|---|---|---|
| Number of ECS tasks | **Exactly one** (`desiredCount=1`; deploy with `minimumHealthyPercent=0`, `maximumPercent=100`) | Staging (`/app/dist/upload-queue`, per-user subfolders and `part-cache/`), export/import files and the logs live on the task's own storage. Key revocation is instant between the cluster workers of one task (IPC) and reaches other tasks only after `API_KEY_CACHE_TTL_SECONDS`. No LISTEN/NOTIFY, no shared file system. |
| Shared storage | **None** — task-local storage for the three data dirs | Follows from one task. Staged-but-unprocessed uploads are lost when the task is replaced (they show up as failed Upload Queue rows). Moving to several tasks needs shared staging first (out of scope). |
| Session store | The Postgres `auth_sessions` store (unchanged) | Already shared by every worker and any future task. |
| `TRUST_PROXY` | A hop count, **measured** on the deployed chain — expected `3` (CloudFront, API Gateway, ALB), never `true`. **Measured value: to be filled in at deploy.** | Every per-source counter (failed-key throttle, login delay, `bounded-counter`, the `ip=` of a security event log line) keys on `clientIp()` resolved through it. Too low → every request looks like the proxy; `true` → `X-Forwarded-For` is caller-controlled. |
| How `TRUST_PROXY` is measured | Send a few `POST /api/v2/logs` with a wrong `X-API-Key` from a known public address; within 10 minutes the `ApiKeyThrottle` summary line reads `… most from <address> (<n>)`. The value is right when `<address>` is the caller's public address (IPv6: its /64) | The throttle summary is the one log line that prints the resolved client address; no diagnostic route is needed. Steps: `security-hardening.md` §12.8. |
| `X-Forwarded-Proto` | Set by the ALB, whose listener behind the VPC Link is https | With `TRUST_PROXY` on, it decides `Secure` and the `__Host-loghub.sid` cookie name per request (`common/session-cookie.ts`). |
| DB TLS | `sslmode=verify-full&sslrootcert=/app/certs/rds-global-bundle.pem` | The image ships the RDS CA bundle (`docker/certs/`). |

## How the `COGNITO_*` variables reach the container

The release kit lists them, commented out, in `release-template/.env.example`; the `app` service
reads them through `env_file: .env` only — there are **no** `environment:` entries for them, so an
unset optional variable stays unset (the app default applies) instead of becoming the empty string,
which `validateModeCognito()` refuses for `COGNITO_SCOPES` / `COGNITO_EMAIL_CLAIM`. A deploy overlay
that does pass them through `environment:` must substitute the defaults (`openid email profile`,
`custom:user.mail`) for unset values, as the Azure note below describes. Register
`https://<public host>/api/v1/auth/cognito/callback` as the app client's callback URL and
`https://<public host>/` as its sign-out URL. `GET /api/v1/auth/config` reports
`{"mode":"cognito-oauth","cognito":{"signInUrl":…,"logoutUrl":…,"providerLabel":…}}`.

## How the variables reach the container

- `AUTH_MODE` reaches the container via `docker-compose.yml`'s `environment: AUTH_MODE: ${AUTH_MODE}`.
- `AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` / `AZURE_REDIRECT_URI` /
  `AZURE_SCOPES` are passed through by the per-environment overlay (`docker-compose.dev.yml`,
  `docker-compose.prod.yml`). Supply them from the deploy pipeline's secret store, never from the
  repo. `AZURE_REDIRECT_URI` is `https://<public host>/api/auth/callback`.
- The release install kit (`release-template/docker-compose.yml`) passes the same five `AZURE_*`
  variables plus `AZURE_AUTHORITY` from the install's `.env`; they are documented, commented out,
  in `release-template/.env.example`. There an unset `AZURE_SCOPES` is substituted with the app's
  own default `openid profile email` in the compose file, because compose turns an unset `${VAR:-}`
  into an empty string, which would fail startup.
- The release kit's `app` service also has `env_file: .env`, so **every** variable of the install's
  `.env` reaches the container, including ones not listed under `environment:` (e.g.
  `SESSION_RETENTION_DAYS`, `PASSWORD_POLICY`, `AI_TOOL_VERSION_CHECK_ENABLED`). A new server env
  var therefore needs no compose edit — only a commented line in `release-template/.env.example`.
  A variable absent from `.env` stays unset, so the app's own default applies.
- Compose `environment:` entries **override** `env_file: .env`, and an unset `${VAR}` resolves to an
  empty string rather than falling back — so a variable missing from the pipeline blanks out whatever
  the deploy host's own `.env` held. An empty `AZURE_SCOPES` is a hard startup failure by design
  (`validateMode4()` in `server/src/auth/config/auth-startup-validation.ts`), distinct from unset,
  which defaults to `openid profile email`.

## Local SSO reference folder

Each developer who works with Azure SSO keeps the real values of their App Registrations in a local
folder, `docs/login-sso-data/`. It is gitignored by `.gitignore` (`/docs/login-sso-data/`), it is
per-developer, and it is never committed. Do not add a `.gitkeep`, a README or any other tracked file
there, and do not paste its values into docs or issues.

What goes there:

- One `env.<environment>` file per Azure App Registration (for example `env.local`, `env.dev`,
  `env.prod`). It holds that registration's values under the names the server reads:
  `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_REDIRECT_URI`
  (`https://<public host>/api/auth/callback`), and optionally `AZURE_SCOPES` and `AZURE_AUTHORITY`,
  as listed in `server/.env.example` (the "Azure Entra ID (Mode 4 — azure-oauth)" block).
- Optional screenshots of the registration's *Authentication* and *API permissions* pages, for
  reference.

How the values are used:

- **Local Mode 4 run:** copy them into `server/.env.local`. That file is not committed and overrides
  `server/.env` (`server/src/app.module.ts` loads it with `override: true`). Also set
  `AUTH_MODE=azure-oauth`. A local-run file (`env.local`) can carry `AUTH_MODE=azure-oauth` and
  `SESSION_SECRET` as well, so it can be pasted into `server/.env.local` as is.
- **Deployed environment:** put them in the deploy pipeline's secret store, as described in
  [How the variables reach the container](#how-the-variables-reach-the-container).

Variable names in these files must be the ones the server reads (`AZURE_*`, `AUTH_MODE`,
`SESSION_SECRET`). The old OIDC names (`AUTH_ISSUER`, `AUTH_CLIENT_*`, `AUTH_SCOPE`/`AUTH_SCOPES`,
`AUTH_SESSION_*`) are not read.

## Verifying the live mode

`GET /api/v1/auth/config` is unauthenticated in every mode and reports the effective mode plus the
non-secret Azure config, so it shows what the running container actually has — no host shell needed:

```sh
curl -s https://<public host>/api/v1/auth/config
# {"mode":"azure-oauth","azure":{"authority":"…/<tenant id>/v2.0","clientId":"<client id>",
#  "redirectUri":"https://<public host>/api/auth/callback"}}
```

If `mode` is anything other than `azure-oauth` on an instance meant to use Azure SSO, that instance is
misconfigured.

## When Azure sign-in fails

Fix it in Azure or in the deploy config — never by changing the mode. Two field notes:

- `AADSTS50011 … redirect URI … does not match` can show up **intermittently**: rejected, then the
  identical `client_id` + `redirect_uri` pair accepted hours later with no deploy and no Portal edit.
  Before changing anything, confirm with the config endpoint above that the pair hasn't moved, and
  retry ~30 minutes later.
- The Azure Portal's *Authentication (Preview)* list is **not** authoritative about what is
  registered — a callback can be accepted by Entra while absent from that view. Read
  **Manage → Manifest** (`web.redirectUris` / `spa.redirectUris` / `publicClient.redirectUris`)
  instead. A URI registered under `spa.redirectUris` rather than `web.redirectUris` is the wrong
  platform for this app's confidential-client exchange (`@azure/msal-node` + `client_secret`) and a
  plausible source of that intermittency.

See `authorization-and-authentificaiton.md` for what the six `AUTH_MODE` values are (`none`,
`password`, `password-confirm`, `azure-oauth`, `strict-managed`, `cognito-oauth`) and how per-mode
route gating works.
