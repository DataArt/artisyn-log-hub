# Setup with AWS Cognito sign-in

> "Our people already sign in through an AWS Cognito user pool. I want them to use the same sign-in
> for Log Hub — no separate passwords, no sign-up page."

That is the `cognito-oauth` sign-in mode. This page sets up a Log Hub server in that mode step by
step: the Cognito app client, the `.env`, the first start and the first sign-in. It also covers
switching an existing server to it. What the mode does in detail (every setting, who becomes
admin, sign-in errors, what is off) is in
[AWS Cognito](authentication-modes.md#aws-cognito-cognito-oauth).

How it works, in short:

- the login page shows one button, "Sign in with (provider)", which opens the Cognito sign-in page
  (or goes straight to your company's identity provider, if the pool federates one);
- Log Hub knows a person **only by the email** in the sign-in token; the first sign-in creates the
  account with the `user` role;
- the **admin** is the address you put in `ADMIN_CONTACT_EMAIL`; that person just signs in through
  Cognito like everyone else;
- no passwords are stored in Log Hub and no email is sent, so SMTP is not needed.

## What you need

| | |
|---|---|
| A server | A Linux VM with Docker Engine and the Compose v2 plugin, as in [Install the server](install-server.md). A local release install (`http://localhost:5003`) works too, for a trial. |
| An address people open | For example `https://loghub.example.com`. It must be `https`; plain `http` is accepted only for `localhost` and `127.0.0.1`. |
| A Cognito user pool | In your AWS account, or a pool your identity team runs. You need the right to create an app client on it, or someone who does it for you with the values from step 2. |
| Your own account in that pool | The email it carries becomes the first admin. |

## 1. Install the server

Run the one-command install on the VM:

```sh
curl -fsSL https://github.com/DataArt/artisyn-log-hub/releases/latest/download/install.sh | sh
cd ~/artisyn-log-hub
```

It creates `~/artisyn-log-hub` with `docker-compose.yml` and a `.env` that already holds a random
`POSTGRES_PASSWORD` and `SESSION_SECRET`. Other ways to install: [Install the server](install-server.md).

## 2. Create the app client in Cognito

Below, `<base>` is the address people open, without a trailing slash, for example
`https://loghub.example.com` (or `http://localhost:5003` for a local install).

**In the AWS console** — Amazon Cognito → User pools → your pool:

1. **Domain.** The pool needs a domain for its sign-in pages (Branding → Domain). Use the Cognito
   prefix domain (`https://<prefix>.auth.<region>.amazoncognito.com`) or a custom one. Note it: it
   is `COGNITO_DOMAIN`.
2. **App client.** App clients → Create app client, type *Traditional web application* — it has a
   **client secret**, which Log Hub needs. Note the client ID and the client secret.
3. **Sign-in settings of the app client** (its *Login pages* / managed login settings):

   | Setting | Value |
   |---|---|
   | Allowed callback URL | `<base>/api/v1/auth/cognito/callback` |
   | Allowed sign-out URL | `<base>/` |
   | OAuth grant type | Authorization code grant |
   | OpenID Connect scopes | `openid`, `email`, `profile` |
   | Identity providers | Cognito user pool, and/or your federated provider |

4. **The pool ID and region** are on the pool's overview page, for example `eu-west-1_AbCdEf123`
   in `eu-west-1`.
5. **Where the email is.** Log Hub reads the email from the token claim `custom:user.mail`
   (`COGNITO_EMAIL_CLAIM`). If your pool keeps the email in another attribute, note its claim
   name (for example `custom:work_email`) for `COGNITO_EMAIL_CLAIM`. A plain pool whose users
   have only the standard `email` attribute needs `COGNITO_EMAIL_FALLBACK=true`: then the
   `email` claim is used when `COGNITO_EMAIL_CLAIM` is missing, and only when the token says
   `email_verified=true`. Make sure no app client can write the attribute that holds the email
   ([Security hardening](security-hardening.md) §12.6).

**Or with the AWS CLI** — the same app client in one command (replace the placeholders; the
answer holds `ClientId` and `ClientSecret`):

```sh
aws cognito-idp create-user-pool-client \
  --user-pool-id <user-pool-id> \
  --client-name log-hub \
  --generate-secret \
  --allowed-o-auth-flows-user-pool-client \
  --allowed-o-auth-flows code \
  --allowed-o-auth-scopes openid email profile \
  --supported-identity-providers COGNITO \
  --callback-urls <base>/api/v1/auth/cognito/callback \
  --logout-urls <base>/
```

For a federated provider, put its name in `--supported-identity-providers` instead of (or next to)
`COGNITO`. A pool without a domain gets one with
`aws cognito-idp create-user-pool-domain --domain <prefix> --user-pool-id <user-pool-id>`.

## 3. Write the `.env`

Edit `~/artisyn-log-hub/.env`. Keep the generated `POSTGRES_PASSWORD` and `SESSION_SECRET`, and
set the sign-in part. Behind a TLS reverse proxy (recommended):

```dotenv
LOG_HUB_DATA_DIR=./loghub-db
POSTGRES_USER=postgres
POSTGRES_PASSWORD=<keep the generated value>
POSTGRES_DB=a-log
SESSION_SECRET=<keep the generated value>
NODE_ENV=production

AUTH_MODE=cognito-oauth
# One proxy in front of the app: its X-Forwarded-For and X-Forwarded-Proto are trusted.
TRUST_PROXY=1

# From step 2.
COGNITO_ISSUER=https://cognito-idp.<region>.amazonaws.com/<user-pool-id>
COGNITO_DOMAIN=https://<prefix>.auth.<region>.amazoncognito.com
COGNITO_CLIENT_ID=<client id>
COGNITO_CLIENT_SECRET=<client secret>
COGNITO_REDIRECT_URI=https://loghub.example.com/api/v1/auth/cognito/callback
COGNITO_LOGOUT_URI=https://loghub.example.com/

# This address becomes the admin. It must be the email Cognito sends for your account.
ADMIN_CONTACT_EMAIL=you@example.com

# Optional — leave a line out rather than empty (an empty value stops the server).
# Only people with an email in these domains may sign in.
#ALLOWED_EMAIL_DOMAINS=example.com
# The federated provider name: people go straight to it, and the button says "Sign in with <name>".
#COGNITO_IDENTITY_PROVIDER=<provider name>
# The token claim that holds the email (default custom:user.mail, then email).
#COGNITO_EMAIL_CLAIM=custom:work_email
```

For a local trial on the default port mapping, use
`COGNITO_REDIRECT_URI=http://localhost:5003/api/v1/auth/cognito/callback`,
`COGNITO_LOGOUT_URI=http://localhost:5003/`, keep `COOKIE_SECURE=false` and drop `TRUST_PROXY`.
The callback and sign-out URLs registered on the app client must be the same two values,
character for character.

Notes on the values:

- `COGNITO_CLIENT_SECRET` is a secret: keep it in `.env` (or your secret store) only. Log Hub never
  shows it or sends it to the browser.
- `TRUST_PROXY=1` means "one proxy". Do not use `true`: it trusts any `X-Forwarded-For` a client
  sends.
- `ALLOWED_EMAIL_DOMAINS` is comma-separated, without `@`, and must include the
  `ADMIN_CONTACT_EMAIL` domain. It is checked on every sign-in, for new and existing accounts.
- Every variable is described in [Server settings](server-configuration.md) and
  [Security hardening](security-hardening.md#32a-aws-cognito-cognito-oauth).

## 4. Start it and watch the first start

```sh
docker compose up -d
docker compose logs -f app
```

On the first start the server creates your admin account. Look for:

```text
Cognito bootstrap: created admin y***@example.com
```

Later starts print nothing like it. If the app stops instead, the log says why:

| The log says | Fix |
|---|---|
| `COGNITO_… environment variable is required when AUTH_MODE requires it` | Set that variable (step 3). |
| `COGNITO_… environment variable must be an absolute https URL (http only for localhost or 127.0.0.1)` | Write the full URL with `https://`; `http://` only for `localhost` / `127.0.0.1`. |
| `ADMIN_CONTACT_EMAIL environment variable is required for AUTH_MODE=cognito-oauth` / `… must be a valid email address` | Set `ADMIN_CONTACT_EMAIL` to your address. |
| `ADMIN_CONTACT_EMAIL domain must be in ALLOWED_EMAIL_DOMAINS …` | Add the admin's domain to `ALLOWED_EMAIL_DOMAINS`, or fix the address. |
| `… must not be set to an empty or blank value (unset it to use the default)` | Remove the empty optional line (`COGNITO_SCOPES=`, `COGNITO_EMAIL_CLAIM=`) or give it a value. |
| `COGNITO_SCOPES environment variable must include openid` | Add `openid` to `COGNITO_SCOPES`, or remove the line. |

After a fix, run `docker compose up -d` again.

## 5. Sign in as the admin

Open `<base>`. The login page shows **Sign in with AWS Cognito** (or **Sign in with
&lt;provider&gt;** when `COGNITO_IDENTITY_PROVIDER` is set). Sign in with your pool account.

How a sign-in goes:

```text diagram=cognito-sign-in
 Browser                      Log Hub                         Cognito
    │ "Sign in with …"           │                               │
    ├───────────────────────────►│ new state, nonce, PKCE        │
    │◄───────────────────────────┤ redirect to <domain>/oauth2/authorize
    ├───────────────────────────────────────────────────────────►│ sign-in page
    │                            │                               │ (or your provider)
    │◄───────────────────────────────────────────────────────────┤ redirect to the
    │                            │                               │ callback URL, code
    ├───────────────────────────►│ exchange the code (client secret)
    │                            ├──────────────────────────────►│ /oauth2/token
    │                            │◄──────────────────────────────┤ ID token
    │                            │ check the token signature, issuer, audience, nonce;
    │                            │ email from the claim; ALLOWED_EMAIL_DOMAINS;
    │                            │ find or create the account
    │◄───────────────────────────┤ Log Hub session, open the app
```

- On the first sign-in the browser asks you to accept the Data Collection Notice, as in every mode.
- **Admin Panel → Users** shows your account with the `admin` role and your name from the token;
  the **Auth** tab shows "AWS Cognito (OIDC)".
- **Log out** in the user menu ends the Log Hub session and the Cognito one, and comes back to the
  login page.

## 6. Let the others in

There is nothing to create: whoever can sign in through the app client gets an account with the
`user` role on their first sign-in. Who that is is decided in Cognito (the pool's users, or your
identity provider), narrowed by `ALLOWED_EMAIL_DOMAINS` when it is set. Make another person an
admin in **Admin Panel → Users** after their first sign-in.

Teams: add a person to a team after their first sign-in — an email without an account cannot be
added.

## 7. Connect the developer machines

Each person signs in, creates an API key and installs the hook in their repositories — the same as
in any other mode: [Quick setup for a small team](small-team-setup.md#7-connect-the-developer-machines)
and [Install the hook](../hook/INSTALL_HOOK.md).

## Switching an existing server to this mode

The email is the identity in every mode, so switching is a change of the `.env` and a restart,
with no data migration:

1. Do steps 2 and 3 on the existing install; keep its database settings.
2. Make sure each person's Cognito email is the email of their Log Hub account — then they sign in
   to their existing account, with all their repositories and sessions. A different email gets a
   new, empty account.
3. `ADMIN_CONTACT_EMAIL`: if that account exists but is not an admin, it becomes the admin and its
   old password, sessions and API keys are cleared (the log shows "Cognito bootstrap: the existing
   account … becomes the admin"). Other accounts keep their API keys, so hooks keep uploading.
4. Restart with `docker compose up -d` and watch the log as in step 4.

Switching back to a password mode later: accounts created by Cognito have no password; each person
sets one with **Forgot password?** (that needs SMTP).

## If something goes wrong

| Symptom | What to do |
|---|---|
| Cognito shows "redirect_mismatch" or "An error was encountered with the requested page" | The callback URL on the app client is not exactly `COGNITO_REDIRECT_URI` (scheme, host, port, path). Fix one of them. |
| "Your email domain is not allowed on this server — ask your administrator." | The email is outside `ALLOWED_EMAIL_DOMAINS`. Add the domain, or the person is not meant to have access. |
| "Your identity provider did not send an email address." | The token has no usable `COGNITO_EMAIL_CLAIM` claim (missing, not an email, or not plain ASCII), and the `email` fallback is off or `email_verified` is not true. Map the email attribute to the app client (scope `email`, attribute read permission), set `COGNITO_EMAIL_CLAIM`, or set `COGNITO_EMAIL_FALLBACK=true`. |
| "Sign in with … failed. Please try again." | The reason is in the log: `docker compose logs app \| grep -i cognito` — for example a wrong client secret (token exchange failed), a wrong `COGNITO_ISSUER` (token refused), or the server cannot reach Cognito (outbound HTTPS to `cognito-idp.<region>.amazonaws.com` and the pool domain must be open). |
| The admin signs in but has the `user` role | `ADMIN_CONTACT_EMAIL` differs from the email Cognito sends for that account. Check the email shown in the user menu, fix `ADMIN_CONTACT_EMAIL` and restart. |
| After **Log out** Cognito shows an error instead of the login page | The sign-out URL on the app client is not exactly `COGNITO_LOGOUT_URI`. |

## Checklist

- [ ] The app client has a client secret, the authorization code grant and the scopes `openid`,
      `email`, `profile`.
- [ ] Its callback URL is `<base>/api/v1/auth/cognito/callback` and its sign-out URL `<base>/`,
      exactly as `COGNITO_REDIRECT_URI` and `COGNITO_LOGOUT_URI`.
- [ ] `AUTH_MODE=cognito-oauth`, all `COGNITO_*` values and `ADMIN_CONTACT_EMAIL` (your Cognito
      email) are set; empty optional lines are removed.
- [ ] Behind a proxy: `TRUST_PROXY=1` (or the proxy's IP), not `true`.
- [ ] The log shows "Cognito bootstrap: created admin …" on the first start.
- [ ] You signed in and see the `admin` role in **Admin Panel → Users**; **Log out** returns to the
      login page.
