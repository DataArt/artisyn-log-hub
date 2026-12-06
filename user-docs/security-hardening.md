# Artisyn Log Hub — Security Hardening & Configuration Guide

This guide describes the security-relevant configuration of an Artisyn Log Hub installation and
the recommended settings for running it beyond a single local user. It applies to the Docker
installation from the GitHub Release install kit (`docker-compose.yml` + `.env`). For the
component layout, see the [Component Reference](component-reference.md); for the installation
procedure, see [Install the server](install-server.md) and the README.md of the GitHub Release
install kit.

## 1. Security model in brief

- **Users** authenticate to the web client with a server-side session (`httpOnly` cookie,
  sessions stored in PostgreSQL). How a session is first established depends on `AUTH_MODE`.
- **Hooks** authenticate to the server with a per-user **API key** in the `x-api-key` header.
  Keys are shown to the user once and stored only as hashes (§3.6).
- **Authorization**: two roles (`admin`, `user`). Repositories and their sessions are private to
  their owner; sharing happens only through teams, governed by the team's access mode (§5).
- **Data at rest** lives in PostgreSQL and in bind-mounted host directories under
  `$LOG_HUB_DATA_DIR`. The application does not encrypt data at rest itself — use host or
  volume encryption if your policy requires it.
- **Data in transit**: the application serves plain HTTP. TLS is terminated by a reverse proxy
  that you place in front of it (see §4).

## 2. Deployment checklist

Use this list before exposing an installation to anyone other than the local user.

| # | Item | Setting |
|---|---|---|
| 1 | Choose an authentication mode other than `none` | `AUTH_MODE=password`, `password-confirm`, `azure-oauth`, `strict-managed` or `cognito-oauth` |
| 2 | Use strong, unique secrets | `POSTGRES_PASSWORD`; `SESSION_SECRET` is generated and stored in the database when unset (§3.5) — if you set it, use ≥ 32 random bytes |
| 3 | Put a TLS-terminating reverse proxy in front of the app | `TRUST_PROXY=1` (or the proxy's IP) |
| 4 | Set the public URL used in emailed links (Modes 2/3, `strict-managed`) | `PUBLIC_BASE_URL=https://<your-host>` — required in production (`strict-managed`: always) |
| 5 | Limit self-registration to your domains (Mode 3) | `ALLOWED_EMAIL_DOMAINS=example.org,example.net` |
| 6 | Make session cookies HTTPS-only | Automatic with `TRUST_PROXY`; otherwise `COOKIE_SECURE=true` |
| 7 | Bind the published port narrowly | `ports:` in `docker-compose.yml` — loopback or the proxy's interface only |
| 8 | Keep the database private | Do not publish the `db` service port |
| 9 | Enforce a password policy (Modes 2/3, `strict-managed`) | `PASSWORD_POLICY=long` (default) |
| 10 | Set data retention to your policy | `SESSION_RETENTION_DAYS` |
| 11 | Restrict filesystem access to `$LOG_HUB_DATA_DIR` | Host permissions; include in backups |
| 12 | Review admin accounts — the first registered user becomes admin (in `strict-managed` and `cognito-oauth`: the `ADMIN_CONTACT_EMAIL` account) | Admin panel → Users |
| 13 | Keep the image up to date | Re-run `install.sh` / `install.ps1` to pull the new release image; migrations run on startup |
| 14 | Read the accepted risks | §11 Known limitations and accepted risks |
| 15 | Internet-facing server: turn on public mode and apply the must-have settings | `REQUIRE_SECURE_CONFIG=true`; §12 Public deployment on AWS: must-have settings |

## 3. Authentication

### 3.1 Authentication modes (`AUTH_MODE`)

The six modes (`none`, `password`, `password-confirm`, `azure-oauth`, `strict-managed`,
`cognito-oauth`), what each is for, the default when `AUTH_MODE` is unset and why Mode 1 must stay
on a loopback-only port are described in [Authentication modes](authentication-modes.md). The
settings each mode needs are in §3.2–§3.4 below; AWS Cognito is in §3.2a and, step by step, in
[Authentication modes — AWS Cognito](authentication-modes.md#aws-cognito-cognito-oauth).

### 3.2 Azure Entra ID (Mode 4)

Required settings: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`,
`AZURE_REDIRECT_URI`, and optionally `AZURE_SCOPES` and `AZURE_AUTHORITY`.

- **Single-tenant only.** `AZURE_TENANT_ID` must be your tenant's GUID. Multi-tenant values
  (`common`, `organizations`, `consumers`) and domain names are rejected and the server does not
  start. If you set `AZURE_AUTHORITY`, it must contain the same tenant GUID as a path segment.
- On sign-in, the server checks that the token's tenant (`tid`) equals `AZURE_TENANT_ID`. An
  account from any other tenant is refused, and the login page shows "Your organization is not
  allowed on this server".
- Register a single-tenant application in your Entra ID tenant.
- Set the redirect URI to `https://<your-host>/api/auth/callback`, matching
  `AZURE_REDIRECT_URI` exactly.
- Store `AZURE_CLIENT_SECRET` in `.env` (or your secret store) only; rotate it before expiry.
- Access control (who may sign in) is managed in Entra ID — e.g. by requiring user assignment for
  the enterprise application.

### 3.2a AWS Cognito (`cognito-oauth`)

Required settings: `COGNITO_ISSUER`, `COGNITO_DOMAIN`, `COGNITO_CLIENT_ID`,
`COGNITO_CLIENT_SECRET`, `COGNITO_REDIRECT_URI`, `COGNITO_LOGOUT_URI` and `ADMIN_CONTACT_EMAIL`;
optionally `COGNITO_SCOPES`, `COGNITO_IDENTITY_PROVIDER`, `COGNITO_EMAIL_CLAIM`,
`COGNITO_EMAIL_FALLBACK`, `COGNITO_ALLOWED_PROVIDERS`, `COGNITO_PROVIDER_EMAIL_DOMAINS` and
`ALLOWED_EMAIL_DOMAINS`.

- Sign-in is the OIDC authorization code flow with PKCE, `state` and `nonce`. They are kept in a
  short-lived signed cookie (`lh_cognito_tx`, 10 minutes, `HttpOnly`, limited to the Cognito
  sign-in path), so starting a sign-in writes nothing to the database. A callback without a valid
  cookie is refused before Cognito is called. The ID token is checked against the pool's
  published keys (RS256), its issuer (`COGNITO_ISSUER`), audience (`COGNITO_CLIENT_ID`), expiry,
  `token_use = id` and the `nonce`; anything else is refused. Cognito's tokens are discarded once
  the Log Hub session exists.
- **Which identity providers may sign in.** `COGNITO_ALLOWED_PROVIDERS` is a comma-separated list
  of Cognito identity provider names (for example `DataArt`). A token from a provider that is not
  listed is refused, and so is a user created directly in the pool unless the list contains
  `COGNITO`. `COGNITO_PROVIDER_EMAIL_DOMAINS` (`Provider:domain,…`, for example
  `DataArt:dataart.com`) binds an email domain to one provider: an address in that domain is
  accepted only from that provider, so another provider in the same pool cannot sign in as a
  `dataart.com` user. Unset, neither check runs. With `REQUIRE_SECURE_CONFIG=true` the server does
  not start without `COGNITO_ALLOWED_PROVIDERS`.
- **Email address.** The email comes from the `COGNITO_EMAIL_CLAIM` claim. It must be plain ASCII.
  When that claim is missing, the sign-in is refused, unless `COGNITO_EMAIL_FALLBACK=true`: then
  the standard `email` claim is used, and only when the token says `email_verified=true`.
- **Accounts are bound to the Cognito subject.** On the first sign-in an account is bound to the
  token's issuer and subject (`iss` + `sub`), and later sign-ins find the account by that binding.
  A sign-in with the email of an account that is bound to another subject is refused and logged
  as a security event. A user whose email changes at the provider keeps signing in to the same
  account. If the provider re-creates a user with a new subject, an admin clears the binding
  (**Admin panel → Users → Clear sign-in binding**) and the next sign-in binds again.
- A refused sign-in returns to the login page with a reason (`state`, `provider`, `email`,
  `domain`, `subject` or `disabled`); the details are in the server log with the email masked.
- The URL settings must be `https` (`http` only for `localhost` / `127.0.0.1`); the server does
  not start otherwise.
- The callback URL registered on the app client is `https://<your-host>/api/v1/auth/cognito/callback`
  and must match `COGNITO_REDIRECT_URI` exactly; the sign-out URL is `https://<your-host>/`.
- Store `COGNITO_CLIENT_SECRET` in `.env` (or your secret store) only. It is never returned by any
  API, including the admin pages.
- Who may sign in is decided in Cognito (and the identity provider it federates). Set
  `ALLOWED_EMAIL_DOMAINS` as a second gate: a sign-in from another domain is refused before any
  account is created or used.
- The admin is the `ADMIN_CONTACT_EMAIL` account, set on every start; the first user to sign in
  is not made admin. It binds to its Cognito subject on its first sign-in, like every account.
  Until then, an existing account is matched by email once — see §11.1.
- An admin cannot rename a user's email in this mode (or in Mode 4): the email comes from the
  identity provider, and a rename could hand the account to another person.

### 3.3 Passwords (Modes 2 and 3, `strict-managed`)

- Hashing: Argon2id with the OWASP parameters (19 MiB memory, 2 iterations, 1 lane). A password
  hashed by an older version with cheaper parameters is re-hashed on its next successful login.
- Strength policy `PASSWORD_POLICY`:

  | Value | Minimum length | Required character classes |
  |---|---|---|
  | `any` | 2 | none — development only |
  | `mid` | 10 | a digit |
  | `long` (default) | 14 | a digit, punctuation, an uppercase and a lowercase letter |

  Maximum length is 128. A policy change applies to passwords set afterwards; existing hashes
  are not invalidated.
- **Brute-force delay**: failed logins are counted per account and per source IP; from the second
  failure each attempt is delayed progressively (1 s, 2 s, 3 s, …) with `429 Retry-After`. The
  counter is in memory per worker process — it is a speed bump, not an account lockout. Behind a
  proxy, set `TRUST_PROXY` so the real client IP is used.
- **Password change** signs out all of the user's other sessions and sends a notification email
  when SMTP is configured — always in Mode 3 and `strict-managed`, and in Mode 2 only when
  `SMTP_HOST` is set.
- **Password reset** tokens are valid for 1 hour; email confirmation tokens for 24 hours; both are
  single-use with a 60-second re-issue cooldown. In `strict-managed` the set-password links that
  the first admin and admin-created accounts get are valid for 24 hours, single-use, with the same
  cooldown ([Strict managed](authentication-modes.md#strict-managed-admin-provisioned-users)).
  The database stores only a SHA-256 hash of each password link, so a database copy holds no
  usable link. A new password that breaks the policy is refused without using the link up. A
  successful reset signs the account out of every session. "Forgot password?" answers the same
  way for every address, also during the cooldown, and sends the email in the background, so
  neither the answer nor its timing tells whether an account exists. Renaming an account's email
  makes the links sent to the old address stop working.
- **Rate limits on account endpoints**: sign-up, forgot-password, resend-confirmation and
  reset-password allow `AUTH_RATE_LIMIT_POINTS` requests (default `5`) per
  `AUTH_RATE_LIMIT_WINDOW_SEC` (default `900`, i.e. 15 minutes), counted per source IP and — for
  sign-up, forgot and resend — per email address.
  - Over the IP limit, the request is answered with `429` and `Retry-After`.
  - Over the per-email limit, sign-up returns `429`; forgot and resend return their normal success
    response but send no email, so the limit does not reveal whether the account exists.
  - `AUTH_RATE_LIMIT_POINTS=0` disables the limits (development only).
  - The counters are in memory per worker process, so with N workers the effective limit is about
    N × the configured value (§11).
- **Email limits (`strict-managed` only)**: on top of the limits above, forgot-password accepts at
  most 20 requests per source IP per hour, and each admin can send at most 100 emails per hour
  through create-user and resend-link (counted per admin, so anonymous requests behind the same
  proxy cannot use up the admin's budget). Over a limit the request is answered with `429` and
  `Retry-After`. The limits are fixed, counted in the database (shared by all worker processes),
  and Modes 1–4 do not have them.
- **Sign-up domain allow-list (Mode 3)**: on an internet-facing Mode 3 server anyone who can
  reach the sign-up page can create an account, so limit sign-up to your domains.
  `ALLOWED_EMAIL_DOMAINS` is a comma-separated list of
  domains (for example `example.org,example.net`). When set, sign-up is accepted only for emails
  whose domain matches an entry exactly — subdomains are not included. Unset or empty means no
  restriction. A malformed value (an entry with `@`, spaces or no dot) stops the server at
  startup. Existing accounts are not affected. In `strict-managed` there is no sign-up; the same
  list limits the addresses an admin can create accounts for.

### 3.4 Email (SMTP)

Settings: `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE`,
`ADMIN_CONTACT_EMAIL`. The rule depends on the auth mode:

- **Modes 1 and 4** (`none`, `azure-oauth`) and `cognito-oauth` never use SMTP.
- **Mode 2** (`password`): SMTP is optional.
  - When `SMTP_HOST` is set, `SMTP_PORT` and `SMTP_FROM` are required (the server does not start
    without them). A relay that cannot be reached at startup only logs a warning; sending is retried
    on the first email.
  - When `SMTP_HOST` is unset, password reset is unavailable: the login page shows
    "Forgot password?" disabled with the hint "SMTP server is not configured", and no reset token is
    issued. Password-changed notifications are not sent, and budget threshold notices stay
    in-app only.
  - `ADMIN_CONTACT_EMAIL` is optional.
- **Mode 3** (`password-confirm`): `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` and `ADMIN_CONTACT_EMAIL`
  are required, and the relay must be reachable at startup — otherwise the server does not start.
- **`strict-managed`**: the same as Mode 3, plus `PUBLIC_BASE_URL` in every environment. On the
  first start the server emails a set-password link to `ADMIN_CONTACT_EMAIL`; if that email
  cannot be sent, the server does not start
  ([Strict managed](authentication-modes.md#strict-managed-admin-provisioned-users)).
- `SMTP_USER`/`SMTP_PASSWORD` are optional (anonymous relay); `SMTP_SECURE` is optional
  (unset = `false`).

Use `SMTP_SECURE=true` (implicit TLS, usually port 465) or a relay that enforces STARTTLS.

Links in emails (sign-up confirmation, resend, password reset, an admin's resend of a pending
registration, set-password links in `strict-managed`) are built only from `PUBLIC_BASE_URL` — never from the request's `Host` header,
which a caller controls. Set it to the canonical HTTPS address users open, for example
`PUBLIC_BASE_URL=https://loghub.example.org`.

- In production (`NODE_ENV=production`, which the Docker image and install kit set), Modes 2
  and 3 refuse to start without an absolute `http(s)` `PUBLIC_BASE_URL`; `strict-managed` refuses
  in every environment.
- Outside production it defaults to `http://localhost:5173` (the development client).
- If it is missing anyway, the email is not sent and the server logs
  `mail: PUBLIC_BASE_URL not set — email link not sent` once per process.
- A budget threshold email ([Budgets](budgets.md#notices-bell-banner-and-email)) takes its link
  to the Spend tab from the same `PUBLIC_BASE_URL`; when it is missing, that email is still sent,
  without the link.

Links shown in the admin panel to a signed-in admin (an admin-generated reset link) still use
the address the admin is using.

### 3.5 Sessions and cookies

- Session cookie: `httpOnly`, `SameSite=Lax`, 1-hour idle lifetime renewed while the app is open,
  signed with `SESSION_SECRET`.
- `Secure` flag: follows `X-Forwarded-Proto` when `TRUST_PROXY` is enabled; otherwise it is set
  unless `COOKIE_SECURE=false`.
- Cookie name: a `Secure` cookie is named `__Host-loghub.sid` (`Path=/`, no `Domain`). The
  `__Host-` prefix makes the browser refuse a cookie of the same name set by a parent or sibling
  domain, so such a cookie cannot replace the session. Without `Secure` (plain-HTTP installs) the
  cookie keeps its old name `connect.sid`. Upgrading an HTTPS install signs every user out once.
- **Disabling a user** (**Admin panel → Users → Disable**) ends all of the user's sessions at
  once, makes their API keys answer `401` from the next request (at most
  `API_KEY_CACHE_TTL_SECONDS`, default 60 s, on a busy worker), and refuses every sign-in. Their
  data is kept, and **Enable** restores the account and its keys. An admin cannot disable their own
  account or the last active admin.
- **Email rename by an admin** ends the renamed user's sessions. It is refused in `azure-oauth` and
  `cognito-oauth`, for the admin's own account and when the new email is the admin's own.
- **Where `SESSION_SECRET` comes from.** On startup the server uses, in this order:
  1. a non-empty `SESSION_SECRET` from the environment (`.env`);
  2. otherwise, the secret stored in the database table `server_secrets`;
  3. otherwise, it generates a random secret (48 bytes), stores it in `server_secrets` and uses it.

  So a fresh install needs no `SESSION_SECRET`, and sessions survive container re-creation. The
  stored secret is as sensitive as the database itself — protect database backups accordingly
  (§9). If the secret cannot be read or stored, the server does not start.
- Changing `SESSION_SECRET` (or deleting the `server_secrets` row when no env value is set)
  invalidates all active sessions. Keep your existing `.env` on upgrade — the install scripts
  generate a `.env` only when it is missing and never overwrite an existing one.
- Known insecure values (the old shipped default, `change-me`, the test secret) and well-known
  database passwords (`postgres`, `secret`, …) are reported at startup in Modes 2–4 with
  `security: known insecure … in use — set a unique value`. The server still starts (§11).

### 3.6 API keys (hook authentication)

- Created by each user under **My API Keys**, with an optional expiry date. Shown once.
- **Key format.** A key looks like `<slug>-<part A>-<part B>`: a 6-character lookup prefix and two
  random 26-character secret parts (about 134 bits each). Part B is stored as a salted SHA3-256
  hash and part A as an Argon2id hash; the server checks part B first and runs Argon2id only when
  it matches. Keys made before 1.6.0 (one secret part, Argon2id) keep working and are marked
  **old format** on the page. To move to the new format, generate a new key, put it in the hook
  config, then revoke the old one. Servers older than 1.6.0 refuse new-format keys.
- **Failed key attempts are throttled.** A client address whose requests fail key validation more
  than `API_KEY_FAIL_LIMIT` times (default 30) in 10 minutes gets `429` with `Retry-After`, and the
  server logs one summary line per window instead of one line per request. A valid key is never
  throttled. Behind a proxy, set `TRUST_PROXY` so the real client address is counted (§4.1).
- **Revocation delay.** A validated key is cached for `API_KEY_CACHE_TTL_SECONDS` (default 60 s);
  after that the key row is checked again (revoked, expired, user disabled). Revoking a key or
  disabling a user also clears the cache at once on the worker that handles the request and on its
  sibling workers.
- **Upload requests are checked before they are read.** On the upload and hook routes the key is
  checked before the request body is unpacked or parsed, so an anonymous request costs the server
  almost nothing.
- A key can be revoked at any time; revoke keys of departing users, disable the user (§3.5), or
  delete the user (which removes their keys and data).
- The hook stores the key in `.artisyn/config/log-hub.local.json`. The installer makes sure the
  file is git-ignored, refuses to install if it is already tracked by git, and restricts it to
  the owner (`0600`) on Linux and macOS. The "Full Auto Install" one-liner puts the key into shell history — avoid it on
  shared machines.
- Recommendation: set an expiry on keys and rotate them periodically.

### 3.7 CSRF protection

Cross-site request forgery protection relies on the session cookie's attributes only:

- The session cookie is `httpOnly` and `SameSite=Lax`. A browser does not attach it to a
  cross-site `POST`, `PUT`, `PATCH` or `DELETE` request (form posts, `fetch` from another site),
  so such a request reaches the server unauthenticated and is rejected.
- There is **no** `Origin`/`Referer` check and **no** CSRF token.
- State-changing operations use non-`GET` methods. `SameSite=Lax` still sends the cookie on a
  top-level cross-site `GET` navigation, so a `GET` route must not change state.

**Token-authorised flows.** Email confirmation and password reset links open a page of the web
client; that page then `POST`s the one-time token from the link. Opening the link alone changes
nothing.

**Allowed exceptions** — `GET` routes with a side effect that was reviewed and accepted:

| Route | Side effect | Why it is accepted |
|---|---|---|
| Public hook installer download | None since 1.6.0 (it used to write a cached version value) | No user data; older hooks call it with `GET` |
| Azure sign-in start and callback (Mode 4) | Starts or completes a login | Protected by the OAuth `state` and `nonce` |
| Cognito sign-in start and callback (`cognito-oauth`) | Starts or completes a login; the start writes only a signed cookie | Protected by the signed `state`, `nonce` and PKCE cookie |
| `GET /me` auto-identify (Mode 1 only) | Logs the local caller in | Accepted only from local callers; Mode 1 has no authentication model |
| Admin logs-archive download | Creates a temporary archive file | Admin only; no data is changed |

The repository export download no longer deletes the export file or job when it is fetched; a
scheduled cleanup removes them after `EXPORT_IMPORT_JOB_TTL_MS` (default 30 minutes).

**Residual risks** (see §11):

- `SameSite` treats every subdomain of the same registrable domain as *same-site*. A page on a
  sibling subdomain (for example an untrusted `blog.example.org` next to
  `loghub.example.org`) can send requests that carry the cookie. Host Log Hub on a domain whose
  sibling subdomains you trust, or on its own registrable domain.
- Old browsers that do not implement `SameSite` send the cookie on every cross-site request.
  Require a current browser for users of the web client.

## 4. Network exposure and TLS

### 4.1 Reverse proxy

Run the app behind a reverse proxy (nginx, Traefik, a cloud load balancer, …) that terminates
TLS, and:

- set `TRUST_PROXY` to the number of proxy hops (`1`) or to the proxy's IP/CIDR — this makes the
  session cookie `Secure` over HTTPS and gives the app the real client IP for the login delay;
- forward `X-Forwarded-Proto` and `X-Forwarded-For`;
- allow large request bodies on `/api/v2/logs` (the hook uploads in chunks of up to ~900 KB; the
  server-side cap is `LOGS_MAX_BODY_MB`, default 2500 MB) and, if admins use repository import,
  on `/api/v1/repositories/*/import/upload` and `/api/v1/repositories/bootstrap-import/upload`
  (capped by `IMPORT_MAX_UPLOAD_BYTES`, §6.4);
- do not replace the application's HSTS, CSP and frame headers (§4.3); the proxy may add headers
  the application does not send, such as `Permissions-Policy`.

The application limits request bodies itself: `POST /api/v2/logs` accepts up to
`LOGS_MAX_BODY_MB` of **unpacked** data (a gzip body is counted after it is unpacked); the hook's
small JSON APIs (turn-end advisor, session attribution, log echo) accept up to 1 MB; every other
route accepts up to 500 KB. A larger body is answered with `413`. A gzip upload whose unpacked size
is more than `LOGS_MAX_GZIP_RATIO` (default 100) times its packed size is refused with `413` once
it passes 16 MiB unpacked, so a small "zip bomb" cannot fill memory. A `Content-Encoding` other
than `gzip` or `identity` (for example `br` or `zstd`) on an upload route gets `415`. Every
released hook stays within these rules.

`POST /api/v2/logs` is the only log upload route. The legacy synchronous `POST /api/v1/logs` was
removed and answers `404`, so a proxy rule only needs to cover `/api/v2/logs`. Hooks older than
1.7.0 still call the removed route and stop uploading until they are upgraded.

`TRUST_PROXY=true` trusts any upstream; prefer a hop count or an explicit address list.

### 4.2 Port publishing

The shipped mapping `127.0.0.1:5003:3000` makes the app reachable from the host only. When the
proxy runs on the same host, keep it that way. Otherwise bind to the specific interface the proxy
reaches (`"<ip>:5003:3000"`) and restrict that port with the host firewall.

**Mode 1 (`AUTH_MODE=none`): publish the port on `127.0.0.1` only.** Inside a container, Mode 1
also trusts the container's default gateway, because that is where host traffic to the published
port comes from. With Docker's userland proxy every inbound connection arrives from that gateway,
so a port published on all interfaces lets every client that can reach it sign in, without a
password, as any user, including the admin. Switch `AUTH_MODE` to another mode before you widen
the mapping. The same holds for an address in `AUTH_NONE_TRUSTED_PEERS` (the installer adds one
when the Docker runtime, e.g. Rancher Desktop, delivers host traffic from neither loopback nor the
gateway): it is trusted only because the port is published on `127.0.0.1`.

The `db` service is not published at all; keep it that way.

### 4.3 HTTP security headers

Set by the application on every response:

- `Content-Security-Policy`: `default-src 'self'`; scripts only from self (no inline scripts);
  `object-src 'none'`; `frame-ancestors 'none'`; `form-action 'self'`; `base-uri 'self'`.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and the other helmet defaults.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` (HSTS, one year). Browsers
  apply it only to responses that reach them over HTTPS, so a plain-HTTP internal deployment is
  not affected. `includeSubDomains` covers every subdomain of the Log Hub host name: serve Log Hub
  on a host name whose subdomains are HTTPS-only too. Do not add a second, conflicting HSTS header
  at the proxy.
- `Cache-Control: no-store` on every `/api/*` and `/health*` response, so no browser or shared
  cache keeps one user's answer for another.
- `upgrade-insecure-requests` is intentionally not set, so plain-HTTP internal deployments keep
  working.

The web client loads no external resources (fonts, CDNs, analytics).

### 4.4 Outbound connections from the server

| Destination | When | How to control |
|---|---|---|
| Azure Entra ID | `AUTH_MODE=azure-oauth` | Mode setting |
| AWS Cognito user pool (`COGNITO_ISSUER` keys and discovery, `COGNITO_DOMAIN` token endpoint) | `AUTH_MODE=cognito-oauth`, on sign-in only (never at startup) | Mode setting |
| SMTP relay | Mode 3 and `strict-managed` always (checked at startup); Mode 2 only when `SMTP_HOST` is set | SMTP settings (§3.4) |
| `registry.npmjs.org` (HTTPS) | Periodic AI tool version check | `AI_TOOL_VERSION_CHECK_ENABLED=false` disables it |
| `platform.claude.com` (HTTPS) | Daily model pricing fetch: reads Anthropic's public pricing page, at most once per 24 h cluster-wide | `MODEL_PRICING_FETCH_ENABLED=false` disables it |
| `openrouter.ai` (HTTPS) | Only when an admin clicks **Import from OpenRouter** on the Model Pricing tab | Not scheduled; don't click the button |
| `api.github.com` (HTTPS) | New Log Hub release check: reads the latest release of the Log Hub GitHub repository so admins see a "new release" badge. Official release images only, at most one call per 24 h cluster-wide | `LOG_HUB_RELEASE_CHECK_ENABLED=false` disables it |

On air-gapped installs set `AI_TOOL_VERSION_CHECK_ENABLED=false`,
`MODEL_PRICING_FETCH_ENABLED=false` and `LOG_HUB_RELEASE_CHECK_ENABLED=false`. No telemetry is sent to the project maintainers or any other
third party.

## 5. Authorization and data visibility

- **Roles**: `admin` (admin panel, user management, pricing, retention, system info) and `user`.
  The admin role grants no access to session data in the app; admins see sessions only through
  their own repositories or a team role (server operators can still reach the database and logs
  directly). Keep the number of admins small; the last admin cannot be deleted.
- **Ownership**: repositories and sessions are visible to their owner only, unless shared
  through a team.
- **Team access modes**:
  - `restricted` (default) — members see only their own sessions; the owner and ADLC trainers
    see members' sessions with prompts; managers see members' sessions and analytics without
    prompt text.
  - `transparent` — every member sees every member's sessions and prompts. A team cannot be
    switched to `transparent` once it has members other than the owner.
- A member becomes visible to the team only after acknowledging a disclosure that explains who
  can read their prompts.
- **A team sees only its members' own data.**
  - A team repository shows only sessions uploaded by **current** members of the team. When a
    member leaves or is removed, the team stops seeing their sessions.
  - A team owner can link a repository URL only when a current member has uploaded data for it.
  - **Unlink** removes only the team's link (and the team's own settings and budgets for it).
    It never deletes anybody's repositories or sessions.
- **"Not yours" looks like "does not exist".** A repository, session, team or export job that the
  caller may not see answers `404`, the same as an id that does not exist, so the answer does not
  confirm that it exists. A team member whose role is too low for an action still gets `403`.
- **Personal configuration stays private.** Other team members see only the names of a session
  owner's personal skills, commands, rules and user-level MCP servers, never their content. Hook
  3.5.0 and later does not upload that content at all; for older hooks the server hides it.

## 6. Data protection and retention

### 6.1 What is stored

Prompts, assistant responses, tool calls and tool results from Claude Code transcripts, git
metadata (remote URL, branch, git user name), OpenTelemetry records and derived statistics.
**Transcripts can contain source code and, if the assistant handled them, secrets.** Treat the
database, upload queue and backups as confidential.

Users are informed of this by a data-collection notice they must accept on first login.

### 6.2 Retention

| Setting | Default | Effect |
|---|---|---|
| `SESSION_RETENTION_DAYS` | `30` | Sessions whose earliest log is older than this are permanently deleted. |
| `SESSION_RETENTION_CHECK_INTERVAL_MS` | `1800000` | Purge job interval. |
| `SESSION_RETENTION_PURGE_BATCH_SIZE` | `200` | Sessions purged per run. |
| `LOG_RETENTION_DAYS` | `5` | Days of server app log files kept, today included (`0` = no age limit). |
| `SQL_LOG_RETENTION_DAYS` | `3` | Days of server SQL log files kept, today included (`0` = no age limit). |
| `LOG_RETENTION_MAX_MB` | `100` | Cap on the total size of server log files; the oldest are deleted first, today's never (`0` = no cap). |
| `LOG_RETENTION_CHECK_INTERVAL_MS` | `3600000` | Log cleanup interval; it also runs at startup. |

On developer machines the hook deletes local OTEL files older than `otelRetentionDays`
(default 7) in `log-hub.json`.

Deleting an account (by the user or by an admin) is a hard delete of the user and all of their
data; there is no recovery.

### 6.3 Reducing sensitive data at the source (hook side)

The hook only monitors and logs — it never blocks a tool call (its optional file-access guardrail
was removed in hook 2.19.0). To stop Claude Code from reading files that should never reach a
transcript, use Claude Code's own permission rules in `.claude/settings.json`:

```json
{
  "permissions": {
    "deny": ["Read(./.env)", "Read(./.env.local)", "Read(./secrets.json)"]
  }
}
```

The hook itself runs only as plain, readable Node.js scripts with no third-party dependencies,
and its OTEL receiver binds to `127.0.0.1` only.

### 6.4 Repository export and import

An export is a zip of a repository's sessions. It contains user email addresses and the
`sourceHost` of the exporting server — treat export files as confidential. An export file and
its job are deleted by a scheduled cleanup after `EXPORT_IMPORT_JOB_TTL_MS` (default 30 minutes),
not when it is downloaded.

Uploaded import files are checked before any data is read:

| Env var | Default | Limit |
|---|---|---|
| `IMPORT_MAX_UPLOAD_BYTES` | 5 GiB | Size of the uploaded zip file |
| `IMPORT_MAX_ENTRIES` | 20,000 | Number of files in the zip |
| `IMPORT_MAX_UNCOMPRESSED_BYTES` | 20 GiB | Total uncompressed size |
| `IMPORT_MAX_ENTRY_BYTES` | 400 MiB | Uncompressed size of one file |

The file must have a `.zip` extension and start with a zip signature. A rejected upload is
deleted and answered with `400`, for example
`Import rejected: entry count exceeded (25000 > 20000). Raise IMPORT_MAX_ENTRIES to allow larger imports.`
A value that is not a positive integer falls back to the default.

## 7. Host, container and database

- Restrict access to the installation directory: `.env` holds `POSTGRES_PASSWORD`,
  `SESSION_SECRET` and, for Mode 4 / `cognito-oauth`, `AZURE_CLIENT_SECRET` / `COGNITO_CLIENT_SECRET`. Recommended: `chmod 600 .env`.
- Restrict `$LOG_HUB_DATA_DIR` (database files, upload queue, logs) to the Docker/service
  account.
- Use a dedicated host or VM; keep Docker Engine and the host OS patched.
- The image starts as root, as before. The app writes only `/app/dist/upload-queue` (staged
  uploads in one subfolder per user, and the part cache), `/app/dist/export-import`,
  `/app/dist/logs` and `/tmp`, so you can run it as a non-root user (for example the image's
  `node`, uid 1000) with a read-only root filesystem: set `user:` and `read_only: true` plus a
  tmpfs on `/tmp` in a compose override, and give those three data folders to that user.
- The image contains the Amazon RDS CA bundle at `/app/certs/rds-global-bundle.pem` for a
  verified TLS connection to Amazon RDS (§12.5).
- Before an upgrade, verify that the database lives on the host bind mount (see `INSTALL.md`,
  "Update to the latest version").

## 8. Logging and monitoring

- Server logs: `$LOG_HUB_DATA_DIR/logs`, daily-rotated files. The server deletes old ones itself
  (hourly and at startup): 5 days of app logs, 3 days of SQL logs and 100 MB in total by default —
  see the `LOG_RETENTION_*` settings in §6.2. Raise them, or set `0` and apply your own
  retention, if your policy requires keeping logs longer.
- The daily log file also starts a new numbered file (`app-<date>.1.log`, `.2.log`, …) when it
  reaches `LOG_FILE_MAX_MB` (default 50). The retention settings count those files too.
- Security events are logged as structured `key=value` lines: login success/failure and applied
  delay, signup, email confirmation, password reset and change, account deletion. They contain
  email addresses and user IDs only — never passwords, hashes or tokens.
- Account and sign-in events are logged as one warning line each, starting with
  `security event <kind>`: user disabled or enabled, email renamed, Cognito provider refused,
  Cognito subject mismatch, sign-in binding cleared. Each line has the acting and target user ids,
  the client address and a JSON `detail` with email addresses masked, for example
  `security event user_disabled actor=1 target=42 ip=203.0.113.7 detail={"email":"j***@example.com"}`.
  They are not stored in the database; search the log for `security event`.
- Requests without a session that end in `401` or `404` are counted and logged as one summary line
  per minute, not one line per request, so scanning traffic cannot flood the log. Every URL written
  to the log is cut at 512 characters, with control characters escaped.
- Admin panel → **Error Logs** shows recent errors; → **System** shows build version, git commit
  and worker status. `GET /health` can be used by external monitoring: it needs no sign-in, and
  its database check is cached for 5 seconds, so frequent polls do not open a database connection
  each.
- Admin panel → **Upload Queue** shows ingestion backlog and failures.

## 9. Backup and recovery

Back up, at minimum:

- the PostgreSQL database (`pg_dump` from the `db` container, or a file-level copy of
  `$LOG_HUB_DATA_DIR/pgdata` while the `db` container is stopped);
- the `.env` file (without it the database password is lost, and — when `SESSION_SECRET` is set
  there — sessions are invalidated; a generated `SESSION_SECRET` lives in the database and is
  covered by the database backup);
- optionally `$LOG_HUB_DATA_DIR/upload-queue` to preserve uploads not yet ingested.

Protect backups with the same controls as the live data (§6.1) and apply the same retention.

## 10. Configuration reference

| Variable | Default | Security relevance |
|---|---|---|
| `AUTH_MODE` | `password` (install kit ships `none`) | Authentication mode (§3.1). |
| `SESSION_SECRET` | generated per install; when unset, generated and stored in the database | Signs session cookies (§3.5). Optional. |
| `PUBLIC_BASE_URL` | unset (`http://localhost:5173` outside production) | Base of emailed links. Required in production for Modes 2/3, always for `strict-managed` (§3.4). |
| `ALLOWED_EMAIL_DOMAINS` | unset (no restriction) | Mode 3 sign-up domain allow-list; in `strict-managed`, the domains an admin can create accounts for (§3.3); in `cognito-oauth`, the domains whose sign-in is accepted (§3.2a). |
| `AUTH_RATE_LIMIT_POINTS` | `5` (`0` disables) | Requests per window on sign-up, forgot, resend and reset (§3.3). |
| `AUTH_RATE_LIMIT_WINDOW_SEC` | `900` | Rate-limit window (§3.3). |
| `NODE_ENV` | `production` in the image and install kit | Enables the production startup checks. |
| `POSTGRES_PASSWORD` | generated per install | Database password. Required. |
| `POSTGRES_USER`, `POSTGRES_DB` | `postgres`, `a-log` | Database identity. |
| `COOKIE_SECURE` | `false` in the install kit | `Secure` cookie flag when `TRUST_PROXY` is off. |
| `TRUST_PROXY` | `false` | Reverse-proxy trust (§4.1). |
| `PASSWORD_POLICY` | `long` | Password strength (§3.3). |
| `AZURE_*` | — | Mode 4 settings (§3.2). |
| `COGNITO_*` | — | `cognito-oauth` settings (§3.2a). `COGNITO_CLIENT_SECRET` is a secret. |
| `SMTP_*`, `ADMIN_CONTACT_EMAIL` | — | Email settings (§3.4): required in Mode 3 and `strict-managed` (where `ADMIN_CONTACT_EMAIL` is also the first admin), optional in Mode 2 (no password reset without `SMTP_HOST`), unused in Modes 1/4. `cognito-oauth` uses no SMTP but requires `ADMIN_CONTACT_EMAIL` as its admin account. |
| `SESSION_RETENTION_DAYS` | `30` | Data retention (§6.2). |
| `LOGS_MAX_BODY_MB` | `2500` (`128` in public mode) | Maximum unpacked log upload size (`POST /api/v2/logs`), §4.1. |
| `REQUIRE_SECURE_CONFIG` | `false` | Public mode: refuses unsafe settings at startup and switches the limits below to their public values (§12.1). |
| `LOGS_MAX_GZIP_RATIO` | `100` | Largest unpacked/packed ratio of a gzip upload, checked past 16 MiB unpacked (§4.1). |
| `API_KEY_FAIL_LIMIT` | `30` | Failed API-key attempts per client address per 10 minutes before `429` (§3.6). |
| `API_KEY_CACHE_TTL_SECONDS` | `60` | How long a validated key is trusted before its row is checked again (§3.6). |
| `RATE_TRACKER_MAX_SOURCES` | `10000` | Client addresses each worker tracks in its rate counters; bounds their memory. IPv6 addresses are grouped by /64. |
| `LOG_FILE_MAX_MB` | `50` | Size at which the daily app log file rotates (§8). |
| `COGNITO_ALLOWED_PROVIDERS`, `COGNITO_PROVIDER_EMAIL_DOMAINS`, `COGNITO_EMAIL_FALLBACK` | unset, unset, `false` | Which Cognito identity providers may sign in, which email domain belongs to which provider, and the `email` claim fallback (§3.2a). |
| `IMPORT_MAX_UPLOAD_BYTES`, `IMPORT_MAX_ENTRIES`, `IMPORT_MAX_UNCOMPRESSED_BYTES`, `IMPORT_MAX_ENTRY_BYTES` | 5 GiB, 20,000, 20 GiB, 400 MiB | Repository import limits (§6.4). |
| `EXPORT_IMPORT_JOB_TTL_MS` | `1800000` | How long export files and import jobs are kept (§6.4). |
| `AI_TOOL_VERSION_CHECK_ENABLED` | on | Outbound call to `registry.npmjs.org`. |
| `MODEL_PRICING_FETCH_ENABLED` | on | Daily outbound call to `platform.claude.com` that keeps Anthropic model prices current. Only the value `false` turns it off. |
| `MODEL_PRICING_FETCH_INTERVAL_MS` | `3600000` | How often each server process checks whether the daily pricing fetch is due (the fetch itself still runs at most once per 24 h). |
| `LOG_HUB_RELEASE_CHECK_ENABLED` | on | Outbound call to `api.github.com` (at most once per 24 h, official release images only) that shows admins a badge when a newer Log Hub release exists. Only the value `false` turns it off. |
| `LOG_HUB_DATA_DIR` | `./loghub-db` | Host directory for all persistent data. |

## 11. Known limitations and accepted risks

These are known gaps that this release accepts. Each entry gives the risk, when it applies and
what an administrator can do about it.

### 11.1 Server and authentication

| Risk | When it applies | What an admin can do |
|---|---|---|
| **Azure accounts are matched by email.** A user is identified by the token's `email` / `preferred_username` within your tenant. An Entra admin who sets another user's `mail` attribute, a guest account with an unverified email, or a re-used UPN can sign in as an existing Log Hub user. | Mode 4 | Restrict who may sign in (user assignment on the enterprise application); do not re-use UPNs; review guest accounts; restrict who can edit user attributes in Entra ID. |
| **A Cognito account is matched by email until its first sign-in.** Since 1.6.0 an account is bound to its Cognito subject (`iss` + `sub`) and later sign-ins use that binding (§3.2a). An account that has not signed in through Cognito yet — an account from before the upgrade, or the `ADMIN_CONTACT_EMAIL` admin on a new install — is bound by whoever signs in first with its email. Whoever can make the pool, or an identity provider it trusts, issue a token with that email before the real owner signs in — a pool admin editing an attribute, a self-service sign-up with a writable email attribute, a re-used address — takes that account. After the binding, such a token is refused and recorded. | `cognito-oauth` | Set `COGNITO_ALLOWED_PROVIDERS` and `COGNITO_PROVIDER_EMAIL_DOMAINS`; keep self sign-up off and make sure no app client can write the email attributes (§12.6); have the admin sign in right after the install or upgrade; in **Admin panel → Users** a bound account offers **Clear sign-in binding**, an unbound one does not; disable accounts that should not sign in. |
| **The first registered user becomes admin.** | Modes 2 and 3 on a fresh database (and the first identify in Mode 1); not `strict-managed` or `cognito-oauth`, where the admin is `ADMIN_CONTACT_EMAIL` | Register your own admin account before exposing the server; review **Admin panel → Users** afterwards. |
| **CSRF protection is `SameSite=Lax` only** (§3.7). A sibling subdomain, or a browser without `SameSite` support, can make cross-site requests that carry the session cookie. | All modes with a browser session | Host Log Hub where every sibling subdomain is trusted (or on its own domain); require current browsers. |
| **Valid API keys are not rate-limited, and the counters are per worker.** Only failed key attempts are throttled (§3.6); a holder of a valid key can upload as fast as the server accepts. The failed-key throttle, the auth rate limits (§3.3) and the login delay are counted per worker process (the `strict-managed` email limits are not: they are counted in the database), so the effective limit is about N × the setting with N workers. | All modes; multi-worker servers | Rate-limit at the reverse proxy or WAF (§12.3); revoke abused API keys or disable the user; lower `AUTH_RATE_LIMIT_POINTS` and `API_KEY_FAIL_LIMIT` to compensate for the worker count. |
| **Known insecure secrets only produce a warning** unless public mode is on. Without `REQUIRE_SECURE_CONFIG=true` the server starts with a well-known `SESSION_SECRET` or database password and logs `security: known insecure … in use`. | Modes 2, 3, 4 and `cognito-oauth` without public mode | Check the startup log; set unique values (or leave `SESSION_SECRET` unset so one is generated); on an internet-facing server set `REQUIRE_SECURE_CONFIG=true`, which refuses a known or short `SESSION_SECRET`. |
| **Account enumeration.** The responses of sign-up, forgot-password and resend-confirmation can reveal whether an email has an account. | Modes 2 and 3 | Keep the auth rate limits on; monitor the security log for bursts; prefer Mode 4 for public-facing servers. |
| **Account deletion needs no password.** A signed-in user deletes their account by typing the confirmation word `delete`; anyone with access to an unlocked session can do it. | All modes | Keep the session lifetime short; back up the database (§9) so a deleted account can be restored manually. |
| **Mode 1 trusts the container gateway.** With Docker port forwarding every connection appears local, so the port binding is the only boundary. | Mode 1 (`AUTH_MODE=none`) | Publish the port on `127.0.0.1` only (the shipped default); switch mode before widening `ports:` (§3.1). |
| **Outbound npm registry check.** The server periodically calls `registry.npmjs.org` to check AI tool versions. | All modes, by default | `AI_TOOL_VERSION_CHECK_ENABLED=false`. |
| **Outbound GitHub release check.** An official release image calls `api.github.com` once a day to learn whether a newer Log Hub release exists. | All modes, by default (official release images only) | `LOG_HUB_RELEASE_CHECK_ENABLED=false`. |
| **Security headers.** `X-Frame-Options` and `Content-Security-Policy` can be sent twice, and the CSP allows `style-src 'unsafe-inline'`. The application sends HSTS with `includeSubDomains` (§4.3), which also tells browsers to use HTTPS for every subdomain of the Log Hub host name. | All modes | Do not add conflicting headers at the proxy; serve Log Hub on a host name whose subdomains are all HTTPS. |
| **Zip export contains personal data.** An export holds user email addresses and the exporting server's `sourceHost`. | Repository export | Treat export files as confidential; delete them after import (§6.4). |

### 11.2 Hook and installer (developer machines)

| Risk | When it applies | What an admin can do |
|---|---|---|
| **Plain `http://` to another host is allowed with a warning.** The hook sends transcripts and the API key unencrypted when `serverUrl` is `http://` and not local. The installer warns about it once at install time (hook 3.5.0 also warned on every session; 3.5.1 no longer does, so the warning does not drown out the hook's other warnings); it is refused only when `requireHttps: true` is in `log-hub.local.json`, which the installer writes when it installs from an `https://` server. | A non-local `http://` `serverUrl` | Serve Log Hub over HTTPS only (an HTTPS-only edge refuses plain HTTP, §12.3) and install from the `https://` address. |
| **Hooks older than 3.5.0 trust the repository they run in.** They read `serverUrl`, `apiKey` and `telemetryDir` from the git root of the session's current folder (a nested or cloned repository can redirect uploads), start every MCP server of a project `.mcp.json` to probe it, pass the configured model name to a shell on Windows, and upload the content of personal skills and MCP configs (the server hides that content from teammates). | Developer machines with an old hook | Upgrade the hook (the **Upgrade Hooks** card or **Copy upgrade cmd**, see [Connect a repository](connect-repository.md)); 3.5.0 reads config only from the installed project, probes only MCP servers Claude Code itself approved, validates model names, never uses a shell for them and keeps `telemetryDir` inside the project. |
| **Telemetry files get default permissions.** Local telemetry and OTEL files are created with the user's default file mode. | Shared or multi-user machines | Use single-user machines; restrict the project directory; keep `otelRetentionDays` low. |
| **`--api-key` on the installer command line.** The key can end up in shell history or the process list. | Full Auto Install one-liner | Use the interactive install on shared machines; rotate the key afterwards. |
| **`log-hub.json` is a tracked file.** It can carry `serverUrl` (the git-ignored `log-hub.local.json` wins when it sets one), `telemetryDir` and the model settings; hook 3.5.0 validates the last two, but a change to the file still changes what the hook does — and where it uploads — for everyone who pulls it. | Every repository with the hook | Review changes to `.artisyn/config/log-hub.json` in code review. |
| **Data from outside the project folder is sent**: the parent folder name, the names, paths and sizes of the user's own skills, plugins and MCP configs (hook 3.5.0 sends their content only for files git tracks in the project), and the absolute `projectRoot`. | Every upload | Inform users (see the data-collection notice); keep secrets out of user-level Claude Code configuration. |
| **The installer is fetched via `npx` with no checksum or signature**, possibly over `http://`. | Installing the hook | Serve Log Hub over HTTPS; pin and review the installer version in your internal registry. |
| **The OTEL loopback receiver has no token.** Any local process of the same user can post OTEL records to it. Browsers cannot (it accepts only `application/json` and sends no CORS headers). | Developer machines with OTEL export enabled | Use single-user machines; disable OTEL export where not needed. |

## 12. Public deployment on AWS: must-have settings

This section lists the settings an **internet-facing** Log Hub needs, in the reference topology:
CloudFront + AWS WAF → API Gateway HTTP API → VPC Link → internal Application Load Balancer → one
ECS Fargate task → Amazon RDS for PostgreSQL, with sign-in through an Amazon Cognito user pool
(`AUTH_MODE=cognito-oauth`). Each item says why it is needed and what goes wrong without it. The
infrastructure team applies the list; a security reviewer can check it item by item. Items that
are not specific to AWS apply to any public deployment.

The variable names are the ones in §10 and in the install kit's `.env.example`. "Public value"
means the value a limit takes when `REQUIRE_SECURE_CONFIG=true` and the variable itself is not set.

### 12.1 Application configuration (ECS task definition and Secrets Manager)

| Setting | Why | What it prevents |
|---|---|---|
| `AUTH_MODE=cognito-oauth`, set explicitly; the deploy pipeline fails when it is missing or different | An unset `AUTH_MODE` falls back to `password` with open sign-up | Anyone on the internet creating an account |
| `REQUIRE_SECURE_CONFIG=true` | Public mode. The server refuses to start when `AUTH_MODE` is unset or `none`, `COOKIE_SECURE=false`, `SESSION_SECRET` is set but shorter than 32 characters or a known placeholder, `PUBLIC_BASE_URL` is not `https`, or `COGNITO_ALLOWED_PROVIDERS` is missing in `cognito-oauth`. It prints one line per broken rule. It also switches the limits in §10 to their public values | A typo or a lost secret in the task definition silently running an open or weakened server |
| `ALLOWED_EMAIL_DOMAINS` set explicitly (e.g. `dataart.com`), and reviewed whenever a client domain is added | Second gate after Cognito: a sign-in from any other domain is refused before an account is created | A mistake in the pool or a federated provider letting in outside addresses |
| `COGNITO_ALLOWED_PROVIDERS=DataArt` | Only the listed Cognito identity providers may sign in; users created directly in the pool are refused unless `COGNITO` is listed (§3.2a) | A personal, trial or misconfigured identity provider in the shared pool signing people in |
| `COGNITO_PROVIDER_EMAIL_DOMAINS=DataArt:dataart.com` | An address in a bound domain is accepted only from its own provider | Another provider in the same pool issuing a `dataart.com` address and taking that account |
| `COGNITO_IDENTITY_PROVIDER=DataArt` | Users go straight to the company sign-in and skip the Cognito chooser | Users signing in through a provider that is not meant for them |
| Adding a client's identity provider | Add it to `COGNITO_ALLOWED_PROVIDERS` and its own email domain to `COGNITO_PROVIDER_EMAIL_DOMAINS` and `ALLOWED_EMAIL_DOMAINS` together, only after review | A new provider able to sign in as users of another domain |
| `COGNITO_EMAIL_FALLBACK` unset (`false`) | The email is read only from `COGNITO_EMAIL_CLAIM`; with the fallback on, the `email` claim is used and must be verified | An unverified or user-editable `email` attribute deciding the account |
| `SESSION_SECRET` of at least 32 random characters, and the database credentials, from AWS Secrets Manager (the task definition's `secrets`, never plain `environment`) | Anyone who can read the task definition or the console sees plain environment values | Forged session cookies and direct database access |
| `COOKIE_SECURE` not set to `false` | The session cookie must never travel over plain HTTP | Session theft on the network |
| `PUBLIC_BASE_URL=https://<public host>` | The canonical address for links; public mode requires `https` | Links pointing at an attacker-controlled `Host` header |
| `NODE_ENV=production` | Turns on the production startup checks and production error answers | Development defaults and verbose errors in production |
| `TRUST_PROXY` set to the **measured** hop count (or the trusted CIDRs) of the CloudFront → API Gateway → ALB chain; never `true` | The app takes the client address from `X-Forwarded-For` only as far as it trusts the proxies. With `true`, any client can write a fake address into the header. With a value that is too low, every request seems to come from the proxy. How to measure it: §12.8 | Login delay, failed-key throttle and rate counters keyed on a spoofed address (anyone escapes them) or on the proxy's address (everyone is throttled together) |
| `X-Forwarded-Proto` set by the ALB, and the ALB listener that API Gateway uses is `https` | With `TRUST_PROXY` on, the app decides from `X-Forwarded-Proto` whether the session cookie is `Secure` and named `__Host-loghub.sid` | Sessions on a non-`Secure` `connect.sid` cookie that a parent-domain cookie can shadow |
| `LOGS_MAX_BODY_MB` at the public value `128` (keep it at 64 or more) | The limit is per request, not per session: hooks 2.6.1 and later split an upload into pieces of at most 16 MB unpacked, so a 200 MB session is many small requests. 128 leaves room for hooks older than 2.6.1, which send the whole transcript in one request | One upload unpacking into gigabytes of memory |
| `LOGS_MAX_GZIP_RATIO` left at `100` | Refuses gzip bodies that unpack more than 100 times past 16 MiB; the highest ratio seen in real uploads is about 37 | Compression bombs |
| Import limits lowered: `IMPORT_MAX_ENTRY_BYTES` 32–64 MB (e.g. `67108864`), `IMPORT_MAX_UNCOMPRESSED_BYTES` about 1 GB (`1073741824`) | The defaults (400 MiB per file, 20 GiB in total) are sized for a private server | An admin's import upload exhausting memory or the task's disk |
| `API_KEY_FAIL_LIMIT` (`30`), `API_KEY_CACHE_TTL_SECONDS` (`60`), `RATE_TRACKER_MAX_SOURCES` (`10000`), `LOG_FILE_MAX_MB` (`50`) | Keep the defaults unless you have measured a reason. They bound key guessing, the revocation delay, the memory of the rate counters and the size of one log file | Key guessing, memory growth from many client addresses, a disk filled by one log file |
| Session store: keep the PostgreSQL `auth_sessions` store (the default) | All workers of the task share it; nothing else is needed | — |
| Outbound calls: allow only the needed hosts — Cognito (`COGNITO_ISSUER` and `COGNITO_DOMAIN`), `registry.npmjs.org`, `platform.claude.com`, `api.github.com` — or turn the calls off with `AI_TOOL_VERSION_CHECK_ENABLED=false`, `MODEL_PRICING_FETCH_ENABLED=false` and `LOG_HUB_RELEASE_CHECK_ENABLED=false` (§4.4) | The server needs no other outbound access | A compromised process reaching anything on the internet |

### 12.2 Container and ECS

| Setting | Why | What it prevents |
|---|---|---|
| Recommended, not required: run as a non-root user (the image's `node`, uid 1000, set as the task definition's `user`), `readonlyRootFilesystem=true`, all Linux capabilities dropped, no privileged mode. The image itself starts as root and works without this | The app writes only the paths in the next row (§7); a new deployment starts with empty volumes, so nothing old is root-owned | A bug in the app writing code or config into the container, or gaining more from a breakout |
| Writable volumes only for `/app/dist/upload-queue`, `/app/dist/export-import`, `/app/dist/logs` and a small `/tmp`, owned by uid 1000 | These are the only paths the app writes. They are outside the served `dist/public`, so nothing the app writes can be downloaded as a static file | Writes into the served folder; a read-only filesystem that blocks the app |
| The image comes from the release pipeline, is referenced **by digest** (`…@sha256:…`), and `gh attestation verify` passes for it before the service is updated | A tag can be moved; a digest cannot. The attestation proves the image was built by the project's release workflow | Running an image someone swapped under the same tag |
| Exactly **one** task: `desiredCount=1`, and deployments stop the old task before the new one serves (`minimumHealthyPercent=0`, `maximumPercent=100`) | Staged uploads, export files and the part cache are on the task's own storage, not shared. The worker processes inside the task share key revocation and the session store | An upload staged on one task and processed on another; a revoked key still working on a second task |
| Logs go to stdout and CloudWatch Logs, with a retention policy on the log group | The task's own log folder is lost when the task is replaced | Losing the evidence of an incident |
| Egress restricted by security groups and a NAT or egress allow-list to the hosts in §12.1 | Same reason as the outbound-call item | Data leaving through an unexpected host |

### 12.3 CloudFront and AWS WAF

| Setting | Why | What it prevents |
|---|---|---|
| `/api/*` and `/health*` use the **CachingDisabled** policy; the origin request policy forwards `Cookie` and `X-API-Key`; only `/assets/*` is cached | The app marks every API answer `Cache-Control: no-store`, but the edge must not cache by its own rules either | One user's data served from the cache to another user; sign-in or uploads failing because a header was dropped |
| HTTPS only: plain HTTP gets `403`, not a redirect | A redirect still lets the first request, with its API key or cookie, cross the network in clear text | API keys and cookies sent unencrypted by a misconfigured hook or bookmark |
| Keep the app's security headers: it already sends HSTS (with `includeSubDomains`), CSP and `X-Frame-Options` (§4.3). CloudFront adds only `Permissions-Policy` | A response-headers policy that overrides them can weaken them or send two different values | Weaker or conflicting browser protections |
| WAF per-IP rate rules on `/api/v2/logs*`, `/api/v1/auth/cognito*` and `/static/*`, plus an overall per-IP rule | The app's own counters are per worker and reset on restart (§11.1); the edge sees every request | Upload and sign-in floods, scraping of the installer download |
| On `/api/v2/logs*`, block a `Content-Encoding` header with any value other than `gzip` or `identity`; allow requests without the header (the hook omits it when it does not compress) | The app answers `415` too, but blocking at the edge saves the request from reaching the task | Compression formats the app does not bound |
| AWS managed rule groups on: `AWSManagedRulesCommonRuleSet` (including its LFI rules), `AWSManagedRulesKnownBadInputsRuleSet` and `AWSManagedRulesAmazonIpReputationList` | Generic protection against common probes | Known attack payloads and known bad sources |
| `/health*` blocked at the edge; the ALB health check calls `GET /health` on the task directly | The health answer is for the load balancer, not for the internet | Free probing of the database state |
| The origin is reachable only through CloudFront: a secret origin header checked by API Gateway, and the ALB internal only | Otherwise the WAF can be bypassed by calling API Gateway or the ALB directly | Every edge rule above being skipped |
| A host name of its own, with no untrusted sibling subdomains | Cross-site request protection is `SameSite=Lax` (§3.7), which treats sibling subdomains as same-site; HSTS `includeSubDomains` also covers subdomains of the host | A page on a sibling subdomain sending requests with the user's session |

### 12.4 API Gateway HTTP API: limits to know

- **10 MB request limit.** A repository import zip larger than 10 MB cannot pass API Gateway.
  Hook uploads are unaffected (900 KB chunks). Either import only smaller archives through the
  public address, or route the import upload paths
  (`/api/v1/repositories/*/import/upload`, `/api/v1/repositories/bootstrap-import/upload`)
  around API Gateway.
- **30-second timeout.** API Gateway answers `504` after 30 s, while the server keeps working on
  the request. Long recomputes and long-range analytics can hit it; pick shorter date ranges
  through the public address. Exports and imports already run as background jobs that the page
  polls.

### 12.5 Amazon RDS for PostgreSQL

| Setting | Why | What it prevents |
|---|---|---|
| Verified TLS: `DATABASE_URL=postgresql://…?sslmode=verify-full&sslrootcert=/app/certs/rds-global-bundle.pem` (the image ships the bundle), and `rds.force_ssl=1` on the instance | Without certificate verification, encryption does not prove the server is your database | A network attacker reading or changing data between the task and the database |
| The app connects as a runtime role that is not the master user; migrations run as a separate role | The master user can change roles and drop databases | A flaw in the app becoming full control of the database |
| Multi-AZ, automated backups and point-in-time recovery on, with an agreed retention | The database is the only copy of all session data | Data loss after a failure or a mistaken delete |
| Encryption at rest with AWS KMS | Snapshots and storage are protected if they leak | Data exposure from a copied snapshot or volume |

### 12.6 Amazon Cognito (the shared user pool and Log Hub's app client)

| Setting | Why | What it prevents |
|---|---|---|
| Log Hub has its **own app client**: authorization code flow with PKCE, `WriteAttributes` empty, the callback URL only on the Log Hub host, and only the company identity provider enabled (another provider only together with its email-domain binding, §12.1) | Sharing another application's client shares its callbacks and permissions | Tokens for Log Hub issued to, or redirected through, another application |
| **No** app client of the pool may write `email` or the attribute in `COGNITO_EMAIL_CLAIM` (`custom:user.mail` by default). Set `WriteAttributes` explicitly on every client: unset means "every mutable attribute" | A user who can change their own email attribute can claim another person's address | Account takeover by editing one's own email |
| "Keep original attribute value active when an update is pending" is on | A changed email stays unverified, and the old value stays in tokens, until the new one is verified | An unverified address appearing in tokens |
| Self sign-up is **off**. Log Hub trusts only a pool where users cannot register themselves | With self sign-up anyone becomes a pool user | Strangers getting tokens Log Hub accepts |
| Federated identity providers are reviewed: personal or trial tenants are removed, and users of removed providers are cleaned up | Every provider in the pool can issue tokens for it | A forgotten test provider signing people in |
| Log Hub admins use MFA at their identity provider, and the admin list is limited to named staff | An admin manages users and keys | A phished admin password becoming control of the server |

### 12.7 Operations

- **Offboarding.** Disable the user in Log Hub (**Admin panel → Users → Disable**, §3.5) as well
  as removing them in Cognito and the identity provider. Disabling ends their sessions and stops
  their API keys at once; removing them only in Cognito leaves a running session and the keys
  working. Delete the account later, when its data is no longer needed.
- **Incident contact.** Name who receives security reports and who can disable accounts and
  revoke keys out of hours.
- **Security events.** Review the `security event` lines (§8) in the CloudWatch logs for
  disabled accounts, renames, refused providers and subject mismatches, and the failed-key
  summaries.
- **Before client users are onboarded:** re-test the fixed findings of the pre-launch review, then
  run an external penetration test.

### 12.8 Topology decisions and how to measure `TRUST_PROXY`

- **One task.** The server keeps staged uploads, export files and the part cache on the task's
  local storage, and a revoked API key is dropped from the cache of every worker inside the task
  at once (other tasks would see it only after `API_KEY_CACHE_TTL_SECONDS`). So the service runs
  exactly one task (§12.2). Scaling out needs shared storage first.
- **Local storage.** The three data folders are storage of that one task, not shared storage.
  With task storage that does not outlive the task, uploads that are staged but not yet processed
  are lost when the task is replaced and show up as failed rows on **Admin panel → Upload Queue**.
  Export files are short-lived anyway (`EXPORT_IMPORT_JOB_TTL_MS`).
- **Measuring `TRUST_PROXY`.** The right value is the number of proxies in front of the task that
  add an entry to `X-Forwarded-For` (CloudFront, API Gateway and the ALB each may add one). Measure
  it once on the deployed chain, because the count depends on how each hop is configured:
  1. Start with the expected value (for CloudFront → API Gateway → ALB, try `3`).
  2. From a machine whose public address you know, send a few uploads with a wrong key, for
     example
     `curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "X-API-Key: wrong" https://<public host>/api/v2/logs`
     (each answers `401`).
  3. Within 10 minutes the server logs one line
     `Failed API keys in the last 10 min: … most from <address> (<count>)`.
  4. The value is right when `<address>` is your public address (for IPv6, your /64 prefix). An
     address of AWS means the value is too low; increase it by one and repeat. Never use `true`.
  5. Record the measured value with the deployment's configuration, and measure again after any
     change to the proxy chain.
