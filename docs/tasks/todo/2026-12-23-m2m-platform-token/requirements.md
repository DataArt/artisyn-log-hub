---
type: "Task"
title: "M2M Token for Running Log Hub Inside a Larger Platform"
description: "A machine-to-machine token whose hash is given to the server in an env var lets an external platform set Log Hub up for its users turnkey: users, roles, API keys, teams, members, repositories and all their settings; an admin M2M page logs every action, and an m2m/ folder ships the docs and the token generator CLI."
---

# 2026-12-23: M2M Token for Running Log Hub Inside a Larger Platform

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** server | client | hooks installer | m2m (new CLI micro-project)
**Owner:** denis.tsyplakov
**Created:** 2026-12-23
**Tracker:** GH-280 https://github.com/DataArt/artisyn-log-hub/issues/280

## Description

Raw idea (owner, translated from Russian):

> I need an M2M token, delivered into the server as securely as possible; I lean towards an
> environment variable. It allows to:
> 1. create teams;
> 2. create users who have not logged in yet, by email, and issue API keys for them;
> 3. add users to a team;
> 4. change team settings (roles, visibility — everything there is);
> 5. look at what else such a token should do — the idea is to make it possible to use Log Hub as
>    part of a larger platform, where the platform configures everything itself from outside.
>
> If the token is given to the server, the admin area has an M2M page with the full list of
> actions, a log: time, IP, what was done.
>
> The server receives the hash of the token in the variable, again a combination of two keys. There
> is an `m2m` folder in git with a doc on how it works and a JS script that generates it; the script
> will most likely need dependencies, so it is a micro-project of a CLI tool.

Reading of the last paragraph: no `m2m/` folder exists in the repository today, so it is a
deliverable of this task. "A combination of two keys" is the scheme of the format-2 API keys
(`server/src/api-keys/api-key.util.ts`): two independent secret parts, one checked with a salted
SHA3-256 and the other with argon2id.

Target use case (owner, 2026-12-23): a platform has its own users, and its developer integrates
Log Hub as one of the platform's modules. The developer wants to set up teams, people and
repositories and to install the Log Hub hooks into the repositories. Two parts do this:

- the **platform's CLI** runs locally on the user's machine, installs the hooks into the
  repositories there, and calls the platform's server;
- the **platform's server** holds the M2M token and configures Log Hub through the M2M API. The
  token never reaches the user's machine.

The platform's users know nothing about Log Hub and read no instructions (owner, 2026-12-23): this is
the reason for the task. The platform must do every setup step for them, so everything below is one
scope, with no later stage.

Context:

- Today every management route needs a cookie session of a person (admin, team owner or manager).
  Nothing lets a machine do it.
- `2026-12-22-pat-api-access-skill` (GH-268) is a different credential: a user's own **read-only**
  token that explicitly cannot manage accounts or credentials. The M2M token belongs to the
  installation, not to a user, and exists to **write** configuration.
- `2026-11-21-cloudwatch-cai-parity` deferred machine access to "a separate m2m API task later"; no
  such task was created until this one.

## Functional Requirements

**Token and delivery**

- FR-1 (two-part token): the token has a non-secret id and two independent random secret parts, as
  in API-key format 2. The server checks the SHA3-256 part first in constant time and runs argon2id
  only on a match.
- FR-2 (delivery): the server gets only the **hash value** of the token through the environment
  variable `M2M_TOKEN_HASHES`; the token itself never reaches the server's configuration, database
  or logs. The value survives `.env` files and Docker Compose unescaped (an argon2 hash contains
  `$`, which Compose interpolates, so it is encoded). It holds one or more comma-separated hash
  values with different token ids, so a token can be rotated without downtime and each platform can
  have its own.
- FR-3 (off by default): without the variable the M2M API is off, its routes answer 404 and the
  admin page is not shown. A malformed value stops the server at startup with a message that names
  the variable and does not print the value.
- FR-4 (`m2m/` folder): a CLI micro-project in the repository root with its own `package.json`: a
  JavaScript generator that prints the token once and the env value for the server, and a document
  on how the token works, how to generate, install, rotate and revoke it, and how to call the API.
  The document also walks through the target use case and states the security rules for the platform:
  the token is an admin-level secret of the platform's server, and that server hands a user an API
  key only for that same user.
  - It lists the calls that set up a user from nothing, in order, and the command with which the
    platform's CLI installs the hooks: the installer the Log Hub server already serves
    (`/static/artisyn-hooks-installer.tgz`), run without a terminal.
  - The hook installer never asks anything when it runs without a terminal: a missing `.claude/` folder
    is created. Today it asks this one question even without a terminal.
  - The document names each step that Claude Code or Log Hub still leaves to the person (trusting the
    folder in Claude Code, the first sign-in, the data-collection notice), so the platform can guide
    them through it.

**What the token can do**

- FR-5 (teams): create, list, read, rename and delete any team, and transfer ownership. The owner is
  a required email of an existing user; the access mode can be set at creation.
- FR-6 (users): create a user by email before their first sign-in, in every auth mode; list users
  and find one by email. The person later signs in to this same account:

  | Auth mode | First sign-in of a user created through M2M |
  |---|---|
  | `none`, `azure-oauth`, `cognito-oauth` | the normal sign-in finds the account by email |
  | `strict-managed`, `password-confirm` | the emailed set-password link, or "Forgot password?" |
  | `password` with SMTP | the same |
  | `password` without SMTP | a link an admin makes in the admin panel and hands to the person |

  Completing an emailed link confirms the email in `password-confirm` too (today only in
  `strict-managed`). Sign-up with such an email keeps answering 409.
  - The set-password email is sent only when the request asks for it; the answer reports the
    delivery result. The token can **never** get the link itself, in any mode (owner, 2026-12-23, after
    the security audit): whoever has it signs in as that person.
  - The request can set the application role (`user` by default, or `admin`), so the platform can
    create the first admin of an empty installation. While there is no admin, creating a `user`
    answers 409 `no_admin_yet`, so nobody becomes admin by accident of being first.
- FR-7 (API keys): issue an API key for a user, including one who has never signed in; the key is
  returned once. The request takes a `name` (required, unique per user) and an optional expiry (none
  by default). List a user's keys (never the values), revoke them, and rotate one: the old value
  stops working and a new one is returned under the same name, with the old expiry unless a new one is
  sent. Only `hook` keys can be issued, listed,
  rotated or revoked: a `vscode` key signs its holder in as the user.
- FR-8 (members): add a user to a team directly, without an "Accept" step, list members and remove
  a member.
- FR-9 (settings): change every setting a team owner or a repository owner can change in the UI,
  with the same validation and rules:
  - team: member flags (`canInvite`, manager, ADLC trainer), access mode (`transparent` /
    `restricted`, with the 409 on switching a team with members to `transparent`), budgets, secret
    patterns;
  - team repository: repository settings and tool-monitor config;
  - a user's own repository: repository settings, tool-monitor config, budgets, secret patterns,
    secret files and the "this repository is public" toggle.
- FR-10 (team repositories): list, link and unlink a team's repositories. A remote git URL can be
  linked before anyone has uploaded a session for it; the "a current member has uploaded data" check
  (409) stays for the UI only. A local path without a git remote is refused with 400, because its
  identity includes a user's email and the token has no user.
- FR-11 (user lifecycle): grant and take away the `admin` role, disable and enable a user, and change
  their email, under the admin panel's rules: the last active admin cannot be disabled or demoted;
  an email change is refused with 409 in `azure-oauth` and `cognito-oauth`, clears the password in
  `strict-managed` and ends the user's sessions.
- FR-12 (safe repeats): creating a team, user, membership or API key that already exists changes
  nothing and answers 409 with a stable error code and the existing object's id and current
  attributes (never a key value), also when the attributes differ or a person created the object. The
  platform applies differences through the update routes. Linking an already linked repository
  returns the existing link. An update equal to the stored values succeeds and changes nothing.
- FR-13 (discovery): a status route tells the platform that the token works, the server version and
  the auth mode.
- FR-20 (repositories): add a repository to a user by its URL before anything is uploaded, so it is
  visible in the UI and can be configured at once; list a user's repositories. The first upload uses
  this same repository.

**What the token cannot do**

- FR-14: the token gives no access to session data: sessions, prompts, logs, analytics, spend. This
  is the existing rule for the admin role. It works only on the M2M API; the UI and hook routes
  refuse it.
- FR-15 (consent): the platform may pass a member's acknowledgement of the team disclosure, when
  adding the member or later; from then on the member's sessions are visible as if they had
  acknowledged it in the UI. The request names the access mode the person was shown, and a mode
  other than the team's current one answers 409. Collecting the consent is the platform's
  responsibility, and the `m2m/` document says so. The log record shows that the acknowledgement
  came through M2M. Without it the member stays invisible to the owner of a `restricted` team until
  they acknowledge the disclosure themselves, as with a forced invite today. The token cannot accept
  the data-collection notice for a person: the UI still shows it at the first sign-in.
- FR-16: the token cannot delete a user account or a repository's data; permanent deletion stays with
  an admin in the UI.

**Admin page and log**

- FR-17 (page): when a token is configured, the admin area has an **M2M** page with the non-secret id
  of each configured token and the full list of actions a token can perform.
- FR-18 (log): the page shows a paged log: time, IP, token id, action, target (team, user, key name)
  and result. The log is stored in the database and survives a restart. It never holds the token, an
  issued API key, a set-password link or another secret.
  - One record per call with a valid token that changes something, or that is refused or fails
    (validation, 403, 404, 409), except by the switch. Successful reads are not logged.
  - Calls with a missing or wrong token, throttled calls and calls refused by the switch are combined:
    one record per source IP, reason and 10-minute window, with a count.
  - Records are deleted after 365 days by default; the period is set by an env variable.
- FR-19 (switch on the page): the M2M page has an on/off switch for the whole M2M API, so an admin can
  set the installation up, turn M2M off, and turn it on again only when it is needed. It is **on**
  when the server first starts with the token configured. The admin's choice is stored and survives a
  restart: a server restarted after "off" stays off. While it is off, every M2M call is refused with
  an answer that says M2M is disabled by the admin, and the refusal is logged (FR-18). The page and its log
  stay available. Only an admin in a cookie session can use the switch, never the token itself;
  each switch is logged with time, IP and the admin.

![M2M admin page wireframe, API switched on](wireframes/m2m-admin-page.svg)

![M2M admin page wireframe, API switched off](wireframes/m2m-admin-page-off.svg)

## M2M API contract

- Base path `/api/m2m/v1`. The token goes in the header `X-LogHub-M2M-Token`: `Authorization: Bearer`
  is taken by VS Code tokens, and `X-API-Key` by hook keys.
- Teams, users and keys are addressed by numeric id. Lists take `limit` / `cursor` and an exact
  filter: `?name=` for teams, `?email=` for users.
- Errors are `{ error, message }` with a stable `error` code. Common answers: 404 when M2M is not
  configured, 401 for a missing or wrong token, 429 with `Retry-After` for a throttled source, 403
  `m2m_disabled` when the switch is off (checked after the token).

| Action | Route | Request |
|---|---|---|
| Status | `GET /status` | |
| List, read teams | `GET /teams`, `GET /teams/:teamId` | |
| Create team | `POST /teams` | `name`, `ownerEmail`, `accessMode?` |
| Rename team, change access mode | `PATCH /teams/:teamId` | `name?`, `accessMode?` |
| Transfer ownership | `POST /teams/:teamId/transfer-ownership` | `ownerEmail` (a current member) |
| Delete team | `DELETE /teams/:teamId` | |
| List members | `GET /teams/:teamId/members` | |
| Add member | `POST /teams/:teamId/members` | `email`, member flags?, `acknowledgedAccessMode?` |
| Change member flags, pass the acknowledgement | `PATCH /teams/:teamId/members/:userId` | `canInvite?`, manager?, ADLC trainer?, `acknowledgedAccessMode?` |
| Remove member | `DELETE /teams/:teamId/members/:userId` | |
| List team repositories | `GET /teams/:teamId/repositories` | |
| Link repository | `POST /teams/:teamId/repositories` | `repoUrl` |
| Unlink repository | `DELETE /teams/:teamId/repositories/:id` | |
| List, read users | `GET /users`, `GET /users/:userId` | |
| Create user | `POST /users` | `email`, `role?`, `sendSetPasswordEmail?` (default false) |
| Change role, email | `PATCH /users/:userId` | `role?`, `email?` |
| Disable, enable user | `POST /users/:userId/disable`, `POST /users/:userId/enable` | |
| List API keys | `GET /users/:userId/api-keys` | |
| Issue API key | `POST /users/:userId/api-keys` | `name`, `expiresAt?` |
| Rotate API key | `POST /users/:userId/api-keys/:keyId/rotate` | `expiresAt?` |
| Revoke API key | `DELETE /users/:userId/api-keys/:keyId` | |
| List, add a user's repositories | `GET`, `POST /users/:userId/repositories` | `repoUrl` |

Settings routes (FR-9) take and return the same bodies as the matching UI routes, without session
data. `<team>` is `/teams/:teamId`, `<repo>` is `/users/:userId/repositories/:repoId`:

| Setting | Team level | User's repository level |
|---|---|---|
| Repository settings (`GET`, `PUT`) | `<team>/repositories/:id/settings` | `<repo>/settings` |
| Tool-monitor config (`GET`, `PUT`) | `<team>/repositories/:id/tool-monitoring` | `<repo>/tool-monitoring` |
| Budgets (`GET`, `POST`, `PUT`, `DELETE`) | `<team>/budgets[/:budgetId]` | `<repo>/budgets[/:budgetId]` |
| Secret patterns (`GET`, `POST`, `PUT`, `DELETE`) | `<team>/secret-patterns[/:patternId]` | `<repo>/secret-patterns[/:patternId]` |
| Secret files (`GET`, `PUT`, `DELETE`) | | `<repo>/secret-files` |
| Public toggle (`PUT`) | | `<repo>/secret-visibility` |

## Non-Functional Requirements

- Security: failed token attempts are throttled per source, as for API keys. The logged IP follows
  `TRUST_PROXY`. The token is accepted only in a request header, never in a URL.
- A successful M2M change and its log record are committed in one transaction: if the record cannot be
  written, the change is rolled back and the call fails. The record of a failed call is written
  separately, after the rollback.
- The switch takes effect on the next call in every server worker.
- The log cannot be grown without bound by unauthenticated calls: the number of tracked sources is
  limited, as in the API-key throttle.
- Backward compatibility: an upgraded server without the variable behaves exactly as before. The M2M
  API is versioned from its first release, because external platforms depend on it.
- Offline first: the generator and its document are available to an operator without internet
  access, not only on GitHub: the release kit ships the `m2m/` folder.
- Tests follow the project policy: contract registry rows for the new routes, and a scenario for the
  provisioning flow.

## Acceptance Criteria

- [ ] AC-1 (FR-1, FR-2): a token made by the generator is accepted by a server started with the
      matching env value; a token with either secret part changed gets 401. The value works
      unchanged from a `.env` file through Docker Compose. With two hash values configured both
      tokens work; after one is removed and the server restarted, only the other does.
- [ ] AC-2 (FR-3): without the variable the M2M routes answer 404 and the admin area has no M2M
      page; with a malformed value the server does not start and the message names the variable.
- [ ] AC-3 (FR-4): following only the document in `m2m/`, an operator generates a token, configures
      the server, makes the listed calls and runs the installer command: a user unknown to Log Hub gets an account, a team,
      a repository and working hooks without typing or answering anything, and their next Claude Code
      session, once they trust the folder, appears in the team. The same works in a repository without a `.claude/` folder.
- [ ] AC-4 (FR-5): the platform creates a team with a given owner, and that owner sees the team
      after signing in; rename, ownership transfer and delete work.
- [ ] AC-5 (FR-6): in each auth mode a user created by email signs in for the first time by the path
      in the FR-6 table, into the same account; no second one is created. On a server without an
      admin, creating a `user` answers 409 `no_admin_yet` and creates nothing, while creating an `admin`
      works.
- [ ] AC-6 (FR-7): an API key issued for a user who never signed in uploads a session through the
      hook, and the session belongs to that user. After rotation the old value is refused and the new
      one works; after revocation the key is refused. A request for a `vscode` key is refused.
- [ ] AC-7 (FR-8, FR-9): the platform adds a member, sets each member flag, changes the access mode
      and removes the member; every setting listed in FR-9 is changed at each of its levels, and the UI
      shows each change. Switching a team with members to
      `transparent` answers 409.
- [ ] AC-8 (FR-10): the platform links a repository nobody has uploaded yet; after a member's first
      upload its sessions appear in the team, subject to FR-15. Unlinking deletes no session data. A
      local path answers 400.
- [ ] AC-9 (FR-11): a user disabled through M2M can neither sign in nor upload with their key;
      enabling restores both. The `admin` role is granted and taken away; the last active admin cannot
      be demoted or disabled. After an email change the user keeps their teams and keys; in the OAuth
      modes the change answers 409.
- [ ] AC-10 (FR-12): running the same provisioning script twice gives the same teams, users,
      memberships, keys and links, without duplicates. Creating a team that exists with another owner
      answers 409 with its id and current owner and leaves it unchanged.
- [ ] AC-11 (FR-13): the status route returns the server version and the auth mode for a valid
      token and 401 for a wrong one.
- [ ] AC-12 (FR-14): the token is refused on session, analytics, admin-panel and hook routes.
- [ ] AC-13 (FR-15): a member added through M2M to a `restricted` team with the acknowledgement
      uploads a session without ever opening the UI, and the team owner sees it. A member added
      without it is asked for the disclosure at first sign-in, and the team owner does not see their
      sessions before that. An acknowledgement of a mode other than the team's answers 409.
- [ ] AC-14 (FR-16): no M2M route deletes a user account or session data.
- [ ] AC-15 (FR-17, FR-18): after a series of changing M2M calls with a valid token, one of them
      refused, an admin sees each of them on the M2M page with time, IP, token id, action, target and
      result; repeated calls with a wrong token appear as one record with a count. The records are
      there after a restart and contain no token or API key. A non-admin cannot open the page or its
      data.
- [ ] AC-16 (FR-19): on the first start with a token the switch is on and calls work. After an admin
      turns it off, the next call with the valid token is refused and changes nothing, also after a
      server restart; after turning it on the same token works again. Both switches and the refused
      call are in the log. The token cannot turn the switch on.
- [ ] AC-17 (FR-20): a repository added to a user before any upload is visible in their UI with its
      settings; the first hook upload creates no second one.

## Common sense considerations

- The token has the power of an admin over accounts, including making someone an admin. A leaked token
  is therefore as bad as a stolen admin account; the switch (FR-19), rotation (FR-2) and the log
  (FR-18) are the means against it.
- The token manages every team and user of the installation, not only those it created.
- A team created by the platform belongs to a real user; there is no special platform account.
- The hash is read only from the environment variable, not from a file: it is not the token.
- There is no IP allow-list in Log Hub; a reverse proxy or firewall can restrict `/api/m2m/`.
- In `strict-managed` and `cognito-oauth` the first admin is `ADMIN_CONTACT_EMAIL`, created at startup;
  in the other modes the platform creates it (FR-6).
- The platform's own CLI is not a deliverable of this task; Log Hub gives it the M2M API, the existing
  hook installer and the document.
- An existing OTEL collector of the user is forwarded to, not replaced: the documented command passes
  `--otel-existing=proxy`.
- The platform should issue one API key per user and machine, because a key's value cannot be read
  again.

## Open Questions

None.

## Notes

<!-- Append timestamped notes here as work progresses -->

- 2026-12-23: `POST /users/:userId/password-link` was built and then removed on the owner's decision: with it a
  token could sign in as any user and read their sessions. The plan and the wireframes were updated.
