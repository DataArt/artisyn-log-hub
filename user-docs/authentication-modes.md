# Authentication modes

`AUTH_MODE` selects how people sign in to the web app. There are six modes:

| Value | Mode | Use it for |
|---|---|---|
| `none` | Mode 1, no password | One user on their own machine. A caller types an email and is signed in as that user, without verification. Only local callers are accepted (localhost and, in a container, the container's default gateway, plus any address listed in `AUTH_NONE_TRUSTED_PEERS` — the installer adds the one a runtime such as Rancher Desktop uses). **Never** for a shared or network-reachable installation. |
| `password` | Mode 2, email and password | A small team on a trusted network. SMTP is optional; without it password reset is unavailable. |
| `password-confirm` | Mode 3, email, password and emailed confirmation | Anything reachable from the internet. An account is usable only after an emailed confirmation link. Needs SMTP: the app refuses to start without a reachable relay. |
| `azure-oauth` | Mode 4, Microsoft Entra ID sign-in | Organizations on Microsoft Entra ID, single tenant. No local passwords. Recommended for organizations that use Entra ID. |
| `strict-managed` | Strict managed, admin-provisioned users | A team where only the admin decides who has an account. Email and password, **no self sign-up**: the admin creates each account and the person gets an emailed set-password link. Needs SMTP: the app refuses to start without a reachable relay. See [Strict managed](#strict-managed-admin-provisioned-users). |
| `cognito-oauth` | AWS Cognito sign-in (OIDC) | Organizations that sign in through an AWS Cognito user pool, including a pool federated to another identity provider. No local passwords, no SMTP. See [AWS Cognito](#aws-cognito-cognito-oauth). |

- In Modes 1–4 the first user to sign in becomes the admin — see
  [Check that you are the admin](install-server.md#check-that-you-are-the-admin). In
  `strict-managed` and `cognito-oauth` the admin is the `ADMIN_CONTACT_EMAIL` account (below).
- An unset `AUTH_MODE` means `password`. The release install sets `none`.
- An unrecognized value, or a mode whose required settings are missing, stops the server at
  startup.
- Routes that belong to a different mode answer `404`.
- The user's email is the identity in every mode, so switching modes needs no data migration.
- A larger platform can create the accounts through the [M2M API](m2m-api.md) in every mode. The
  person then signs in to that same account.
- In `password-confirm`, setting a password through an emailed link also confirms the email address.
  A link that an admin hands over does not.

> **Important.** The release install ships with `AUTH_MODE=none` and publishes the app on
> `127.0.0.1:5003` only. That loopback-only port binding is the actual security boundary of
> Mode 1: with Docker's port forwarding every connection appears to come from the container
> gateway, which Mode 1 trusts. **Change `AUTH_MODE` in the same edit in which you widen the
> `ports:` mapping.**

The settings each mode needs are in
[Security Hardening & Configuration](security-hardening.md): Azure Entra ID (§3.2), passwords
and the sign-up domain allow-list (§3.3) and email (§3.4). The variables are listed in
[Server settings](server-configuration.md). AWS Cognito is set up as described in
[AWS Cognito](#aws-cognito-cognito-oauth) below.

## AWS Cognito (`cognito-oauth`)

`AUTH_MODE=cognito-oauth` signs people in through an AWS Cognito user pool with OpenID Connect
(authorization code flow with PKCE). The login page shows one button, "Sign in with
(provider)"; there is no password, no sign-up page and no "Forgot password?". The admin page
shows the mode as "AWS Cognito (OIDC)". To set up a server in this mode step by step, see
[Setup with AWS Cognito sign-in](cognito-setup.md).

**In the AWS console** — on the user pool:

1. Give the pool a domain (the Cognito domain or a custom one) — this is `COGNITO_DOMAIN`.
2. Create an app client **with a client secret**, the *Authorization code grant* flow and the
   scopes `openid`, `email` and `profile`.
3. Register on the app client, with `<base>` being the address people open (for example
   `https://loghub.example.com`, or `http://localhost:5003` for a local release install):

   | Cognito setting | Value |
   |---|---|
   | Allowed callback URL | `<base>/api/v1/auth/cognito/callback` |
   | Allowed sign-out URL | `<base>/` |

4. If the pool federates another identity provider (for example a SAML or OIDC provider for your
   company's directory), enable it on the app client and note its provider name.

**Required settings** — the server does not start without them:

| Variable | Value |
|---|---|
| `COGNITO_ISSUER` | `https://cognito-idp.<region>.amazonaws.com/<user-pool-id>`. The server reads the pool's keys from it to check every sign-in token. |
| `COGNITO_DOMAIN` | The pool's domain, for example `https://<prefix>.auth.<region>.amazoncognito.com`. |
| `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET` | The app client. The secret is never shown in the app or sent to the browser. |
| `COGNITO_REDIRECT_URI` | The callback URL registered above, exactly. |
| `COGNITO_LOGOUT_URI` | The sign-out URL registered above, exactly. |
| `ADMIN_CONTACT_EMAIL` | The email address of the admin (below). |

The URL settings must be `https`; `http` is accepted only for `localhost` and `127.0.0.1`.

**Optional settings** — leave them out rather than empty (an empty value stops the server):

| Variable | Default | What it does |
|---|---|---|
| `COGNITO_IDENTITY_PROVIDER` | none | The federated provider name. It is sent to Cognito as `identity_provider`, so people go straight to that provider instead of the Cognito chooser page, and it labels the login button ("Sign in with (name)"). Without it the button says "Sign in with AWS Cognito" and Cognito shows its own page. |
| `COGNITO_EMAIL_CLAIM` | `email` | The sign-in token claim that holds the person's email. The standard `email` claim counts only when the token says `email_verified=true`. When the claim is missing the sign-in is refused, unless `COGNITO_EMAIL_FALLBACK` is on. |
| `COGNITO_NAME_CLAIMS` | `given_name,family_name` | Comma-separated token claims whose values, joined with a space, make the display name, for a pool that keeps names in custom attributes (for example `custom:first_name,custom:last_name`). When none of them is in the token, `name` is used. |
| `COGNITO_EMAIL_FALLBACK` | `false` | `true` uses the standard `email` claim when `COGNITO_EMAIL_CLAIM` is missing, and only when the token says `email_verified=true`. |
| `COGNITO_ALLOWED_PROVIDERS` | none (no check) | Comma-separated Cognito identity provider names allowed to sign in, for example `MyIdP`. A user created directly in the pool passes only when the list contains `COGNITO`. Required with `REQUIRE_SECURE_CONFIG=true`. |
| `COGNITO_PROVIDER_EMAIL_DOMAINS` | none | `Provider:domain,…`, for example `MyIdP:example.com`: an email in that domain is accepted only from that provider. |
| `COGNITO_SCOPES` | `openid email profile` | Space-separated scopes; must include `openid`. |
| `ALLOWED_EMAIL_DOMAINS` | any | Comma-separated domains. A sign-in with an email outside them is refused, for new and existing accounts alike; the `ADMIN_CONTACT_EMAIL` domain must be in the list. |

SMTP is not needed: this mode sends no email.

**Who is who.** On the first sign-in the email from the token (trimmed, lower-cased) picks the
account: a person whose email already has an account signs in to it, anyone else gets a new account
with the `user` role. That account is then bound to the person's Cognito identity (the token's
issuer and subject), and later sign-ins use the binding: a token with the same email but another
Cognito identity is refused. If the identity provider re-creates a person with a new identity, an
admin uses **Admin Panel → Users → Clear sign-in binding** and the next sign-in binds again. An
admin cannot rename a user's email in this mode. The Cognito user name is never used. The name shown in the user menu and
in **Admin Panel → Users** comes from the token (the `COGNITO_NAME_CLAIMS` claims, `given_name` and `family_name` by default,
otherwise `name`) and is refreshed on each sign-in; without one the email is shown.

**The admin.** On every start the app makes the `ADMIN_CONTACT_EMAIL` account the admin. If it
is already an admin, nothing happens. If there is no such account, an admin account without a
password is created; its owner just signs in through Cognito with that email. If it is a
non-admin account (for example from an earlier mode), it becomes the admin and its password,
sessions and API keys are cleared. No email is sent. Everyone else who signs in is a regular
user; the first user to sign in does **not** become the admin in this mode.

**Sign-in errors** on the login page:

| Message | Cause |
|---|---|
| "Your email domain is not allowed on this server — ask your administrator." | The email is outside `ALLOWED_EMAIL_DOMAINS`. No account is created. |
| "Your identity provider did not send an email address." | The token has no usable `COGNITO_EMAIL_CLAIM` claim (missing, not an email, or not plain ASCII), and the `email` fallback is off or not verified. Map the email attribute in the pool, set `COGNITO_EMAIL_CLAIM`, or set `COGNITO_EMAIL_FALLBACK=true`. |
| "Sign in with (provider) failed. Please try again." | Anything else — an expired attempt, a refused token, Cognito unreachable, a provider not in `COGNITO_ALLOWED_PROVIDERS` or not bound to the email's domain, an account bound to another Cognito identity, or a disabled account. The reason is in the server log. |

**Signing out** ends the Log Hub session and then opens the Cognito sign-out page, which returns
to `COGNITO_LOGOUT_URI`.

**What is off in this mode:** sign-up, email confirmation, "Forgot password?", password change,
the admin's "Reset Password" link and pending registrations. API keys for the hook work as in
every mode.

**Switching.** The email is the identity, so you can switch to and from `cognito-oauth` without a
data migration: an existing account is reused by whoever signs in through Cognito with its email.
Accounts created by Cognito have no password; after a switch to a password mode they set one
through "Forgot password?".

## Strict managed (admin-provisioned users)

`AUTH_MODE=strict-managed` is email and password sign-in in which nobody can create their own
account. The admin page shows it as "Strict managed — admin-created accounts only (Mode 5)".
To install a server in this mode step by step, see
[Setup where only the admin creates accounts](admin-managed-setup.md).

**Required settings** — the server does not start without them:

| Variable | Value |
|---|---|
| `PUBLIC_BASE_URL` | The address people open, for example `https://loghub.internal`. Every way in is an emailed link built from it, so it is required in every environment, not only in production. |
| `ADMIN_CONTACT_EMAIL` | The email address of the first admin. The login page names it as the person who creates accounts. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | The mail relay. It must be reachable when the app starts. `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE` and `SMTP_REQUIRE_TLS` are optional, as in Mode 3. |

`ALLOWED_EMAIL_DOMAINS` is optional: when set, the admin can create accounts, and rename an
account's email, only for those domains (the `ADMIN_CONTACT_EMAIL` account itself is not checked).

**The first admin.** On the first start the app creates an account for `ADMIN_CONTACT_EMAIL`
with the `admin` role and no password, and emails it a set-password link. If that email cannot be
sent, the app does not start and changes nothing — fix the SMTP settings and start it again.
Later starts send no email. If that address already has an **admin** account, nothing happens.
If it has a non-admin account (for example a sign-up from another mode, which anyone could have
made with that address), the account becomes the admin only through the mailbox: its password,
sessions and API keys are cleared and the same set-password email is sent.

**The admin creates every other account.** In **Admin Panel → Users → + Create user** the admin
enters an email, a role (User or Admin) and optionally a team. The person gets an email with a
set-password link and sets a password on a page titled "Set your password"; the page shows the
password rules before the first try, and a password that breaks them does not use the link up.
Until the password is set the **Password** column shows `Not set` and the admin can
**Resend link**, which makes the earlier links stop working. **Resend link** becomes available 60
seconds after the previous link (from **+ Create user** or a resend); the button counts down, also
after a page reload. Users created by a repository import show `Imported`: they are placeholders,
not accounts, and get no link — create a real account for that email instead.

**Links:**

| Link | Valid for |
|---|---|
| Set-password link (first admin, created account, resend) | 24 hours, works once |
| "Forgot password?" link | 1 hour, works once |

A used or expired link shows "This link is invalid or has expired". The page then points to
"Forgot password?". Using any link makes the account's other outstanding links stop working and
signs the account out everywhere. Renaming an account's email (**Admin Panel → Users**) makes the
links already sent to the old address stop working and clears the password: the person sets a new
one through **Resend link** or "Forgot password?" at the new address. An admin cannot change
their own email in this mode — another admin does it.

**"Forgot password?" works for every account**, including one whose owner has not set a password
yet (that person gets a "Set your Log Hub password" email) — so a person whose set-password link
expired can get a new one without the admin. It answers the same for every address and never
cancels a link the admin sent. Within 60 seconds of the previous link for the same account (from
"Forgot password?" or from the admin) it sends nothing new — the earlier email is the one to use.

**Every account must prove its email.** An account signs in only after it has used a link mailed
to it. An account that never did — for example a sign-up left unconfirmed in Mode 3, or one from
Mode 2 — is refused with "This account has to verify its email first" (its old sessions end
too); "Forgot password?" sends it a link that verifies it.

**What is off in this mode:**

- the sign-up page and its link on the login page (`#/signup` and confirmation links open the
  login page);
- email confirmation and "resend confirmation";
- the admin's "Reset Password" link that the admin copies and sends by hand — use **Resend link**
  or "Forgot password?" instead;
- adding an email without an account to a team ("add them anyway"), on both the **Members** and
  the **Invitations** tab: only the admin creates accounts, a team invitation goes to an existing
  account only.

An account without a password cannot sign in and so cannot create an API key for the hook.

**Email limits.** "Forgot password?" accepts at most **20 requests per client IP per hour**; each
admin can send at most **100 emails per hour** through **+ Create user** and **Resend link**. Above
that the server answers `429` with `Retry-After`. The limits are fixed (not configurable), shared
by all worker processes and apply only in this mode. Behind a reverse proxy set `TRUST_PROXY` to
the number of proxies (for example `1`) or to their addresses, so the real client IP is counted —
`true` trusts any `X-Forwarded-For` value a client sends.

**Switching.** The email is the identity, so you can switch from another mode to
`strict-managed` and back without a data migration. Users who already have a password and a
confirmed email keep signing in with it; others first verify their email through "Forgot
password?" (see above). New people get an account only from the admin. Accounts without a
password (for example those created by Entra ID sign-in in Mode 4) set one through "Forgot
password?" or a **Resend link** from the admin. Accounts that set their password through a link
count as confirmed, so a later switch to Mode 3 does not lock them out.
