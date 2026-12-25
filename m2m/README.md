# Log Hub as a module of a larger platform: the M2M API

A platform that has its own users can set up Log Hub for them. Its server calls the M2M
(machine-to-machine) API of Log Hub with one token and creates users, teams, API keys, repositories
and settings. The platform's users need to know nothing about Log Hub.

The folder `m2m/` of the release archive `artisyn-log-hub-<version>.zip` holds:

| File | What it is |
|---|---|
| `generate-token.js` | Generates the token. One file, needs only Node.js 22 or newer and no internet access |
| `README.md` | This guide |

In the source repository `generate-token.js` is a build output: run `npm ci` and `npm run build` in
`m2m/`, then take `m2m/build/generate-token.js`.

Contents: [Who does what](#who-does-what) · [The token](#the-token) ·
[Security rules](#security-rules-for-the-platform) · [Consent](#consent-is-the-platforms-responsibility) ·
[Set up a user from nothing](#set-up-a-user-from-nothing) · [Install the hooks](#install-the-hooks) ·
[What is left to the person](#what-is-left-to-the-person) · [API reference](#api-reference)

## Who does what

| Part | Runs on | Does |
|---|---|---|
| The platform's server | your infrastructure | Holds the M2M token and calls the M2M API |
| The platform's CLI | the user's machine | Asks the platform's server for the user's API key and runs the hook installer. It never sees the M2M token |
| Log Hub | your infrastructure | Knows only the hash of the token, and logs every change made with it |

## The token

The token looks like `lhm_<id>-<part A>-<part B>`. The id is not a secret: it names the token in the
log and on the admin page. The two parts are independent random secrets. Log Hub is configured with a
**hash value**, from which the token cannot be recovered: a salted SHA3-256 of part B, which is
checked first, and an argon2id hash of part A. The token itself is never stored in Log Hub's
configuration, database or logs.

The M2M API is off until a hash value is configured.

### Generate

```sh
node generate-token.js
```

It prints the token, once, and the line `M2M_TOKEN_HASHES=…` for the Log Hub server. It writes no
file and sends nothing. `--json` prints `{ "token", "id", "hash" }` instead, where `hash` is the hash
value.

**Without Node.js on the host**, run it in the Log Hub image, which contains Node.js. Run this in the
folder that contains `m2m/`, with the image version from your `docker-compose.yml`. The command is
the same in a Linux or macOS shell and in PowerShell:

```sh
docker run --rm --network none -v "${PWD}/m2m:/m2m:ro" --entrypoint node ghcr.io/dataart/artisyn-log-hub:<version> /m2m/generate-token.js
```

### Install

1. Put the token into the secret store of the platform's server.
2. Add the printed line to the `.env` of the Log Hub server. The value needs no quotes or escaping.
3. Apply it with `docker compose up -d` in the install directory.
4. Check it from the platform's server:

   ```sh
   curl -H "X-LogHub-M2M-Token: <token>" https://log-hub.example.com/api/m2m/v1/status
   ```

A malformed value stops the server at startup, with a message that names `M2M_TOKEN_HASHES`.

An admin of Log Hub now sees the page **Admin → M2M**: the ids of the configured tokens, everything a
token can do, a log of the calls and a switch that turns the whole M2M API off and on. The switch is
on at first, and the admin's choice survives a restart. The log keeps records for 365 days;
`M2M_LOG_RETENTION_DAYS` changes that.

### Rotate

`M2M_TOKEN_HASHES` takes several hash values separated by commas, so a token is replaced without an
outage. Several platforms can also have one token each.

1. Generate a new token.
2. Put both hash values into `.env`, `M2M_TOKEN_HASHES=<old hash>,<new hash>`, and run
   `docker compose up -d`. Both tokens work.
3. Give the platform's server the new token. The field `tokenId` of `GET /status` shows which one it
   uses.
4. Remove the old hash value and run `docker compose up -d` again.

### Revoke

Remove the hash value of the token from `.env` and run `docker compose up -d`. Without any hash value
the M2M API is off.

If a token has leaked, first turn the switch on **Admin → M2M** off: it stops every token at the next
call, without a restart. Then replace the token and read the log. Whoever had the token could add
team members and managers and issue API keys, so look for such calls and undo them.

## Security rules for the platform

- **The token is an admin-level secret of the platform's server.** It manages every team and user of
  the installation, not only those the platform created.
- Never send the token to a user's machine, a browser or a CLI. Never put it into a URL, a
  repository or a log.
- **Hand an API key only to the user it was issued for**, after your server has authenticated that
  user. Whoever has the key uploads sessions as that user.
- Issue one API key per user and machine. A key's value is returned once and cannot be read again.
- Call Log Hub over HTTPS. If only the platform's server needs the M2M API, let your reverse proxy or
  firewall allow `/api/m2m/` from its address only.

What the token cannot do: get a password link or sign in as someone; make someone an admin of Log Hub;
change the email address of an account; delete a user account or a repository's data; accept the data-collection notice for a person; turn the M2M switch on; call any
route outside `/api/m2m/v1`. No route returns sessions, prompts, logs, analytics or spend.

That does not make a stolen token harmless. It can still open the way to other people's sessions
indirectly, by making an account of the thief a manager or the owner of a team. So protect it like the password of an admin.

## Consent is the platform's responsibility

Log Hub collects full Claude Code transcripts: prompts, file contents, command output. The first
upload also includes earlier sessions of the same repository that are still on the machine. **Tell
people what is collected, who can see it and how long it is kept before you install the hooks for
them**, and check that this fits your data-protection rules.

In a `restricted` team nobody else sees a member's sessions until the member has acknowledged the
team's disclosure. Log Hub asks for it at the member's sign-in. If your platform has shown the
disclosure itself and the person agreed, pass the access mode the person was shown as
`acknowledgedAccessMode`, when you add the member or later. From then on their sessions are visible
as if they had acknowledged it in Log Hub.

- Send it only for a person who really agreed. Collecting the consent, and being able to prove it, is
  the platform's responsibility. Log Hub logs that the acknowledgement came through M2M.
- It must be the current mode of the team; otherwise the answer is 409 `access_mode_mismatch`.

Log Hub shows these texts. Show them, or your own text with the same content:

**Restricted team**

- Your sessions stay visible to you at all times.
- The team owner can read all of your sessions, including your prompts, and sees your secret-finding
  counts.
- Managers (co-owners) can do everything the owner can: read all of your sessions and prompts, see
  analytics and your secret-finding counts, and export your sessions.
- ADLC trainers (session readers) can read all of your sessions, including your prompts — now and for
  everything you have already written. They see no analytics and no secret findings.
- No other team member sees your sessions at all.
- Application administrators get no access through their admin role — only through a role they hold in
  this team.

**Transparent team**

- Your sessions stay visible to you at all times.
- Every member of this team can read all of your sessions, including your prompts.
- You can read every other member's sessions and prompts on the same terms.
- Secret findings: the team owner sees per-person counts of secret findings in this team's
  repositories, including yours. Nobody but you sees masks, file paths, commands or session links of
  your findings.

## Set up a user from nothing

The platform's server makes these calls in this order. Paths are relative to `/api/m2m/v1`.

| # | Call | Notes |
|---|---|---|
| 1 | `GET /status` | The token works; `authMode` tells how people will sign in |
| 2 | No call: the server has an admin | On a new server the first person to sign in becomes the admin; in `strict-managed` and `cognito-oauth` it is the account of `ADMIN_CONTACT_EMAIL`. Until there is an admin, `POST /users` answers 409 `no_admin_yet` |
| 3 | `POST /users` `{ "email": "ann@example.com" }` | Gives the `userId`. Create the team's owner the same way |
| 4 | `POST /teams` `{ "name": "Payments", "ownerEmail": "lead@example.com" }` | Once per team. Gives the `teamId`. The owner is a member already |
| 5 | `POST /teams/:teamId/repositories` `{ "repoUrl": "https://git.example.com/acme/api.git" }` | Once per repository. Nobody needs to have uploaded a session for it. The team sees only the sessions of linked repositories |
| 6 | `POST /teams/:teamId/members` `{ "email": "ann@example.com", "acknowledgedAccessMode": "restricted" }` | `acknowledgedAccessMode` only with the person's [consent](#consent-is-the-platforms-responsibility) |
| 7 | `POST /users/:userId/repositories` `{ "repoUrl": "https://git.example.com/acme/api.git" }` | Optional: the person sees the repository, and it can be configured, before the first upload |
| 8 | `POST /users/:userId/api-keys` `{ "name": "ann-laptop" }` | Gives `key`, once. Send it to the platform's CLI on that user's machine |

Then the CLI [installs the hooks](#install-the-hooks).

**Repeating the calls is safe.** When the user, team, member or API key exists, the answer is 409 with
the object in `existing`, and nothing is changed. So a script takes the id either from the created
object or from `existing`:

```js
const BASE = 'https://log-hub.example.com/api/m2m/v1';

async function createOrGet(path, body) {
  const response = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-LogHub-M2M-Token': process.env.LOGHUB_M2M_TOKEN },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  if (response.ok) return answer;
  if (answer.existing) return answer.existing;
  throw new Error(`${path}: ${response.status} ${answer.error}: ${answer.message}`);
}

const user = await createOrGet('/users', { email: 'ann@example.com' });
```

- `existing` may differ from what you asked for: a team may have another owner, a member other flags
  or no acknowledgement. Compare, and apply a difference with the update routes.
- `existing` of an API key has no `key`. If the value is lost, rotate the key to get a new one.
- Linking or adding a repository again answers 200 with the existing one.

## Install the hooks

The hooks collect the sessions on the user's machine. Log Hub serves their installer. The machine
needs Git, Claude Code and Node.js 22 or newer with `npx`.

For each repository, the platform's CLI:

1. reads the field `version` of `GET <server>/static/installer-version.json`. The address is public
   and needs no key. Do not use the `version` of `/status`: that is the version of the server;
2. runs this command in the root of the repository, without a terminal (standard input closed or
   ignored):

   ```sh
   npx --yes "<server>/static/artisyn-hooks-installer.tgz?v=<hook version>" install --server-url "<server>" --api-key "<key>" --otel-existing=proxy
   ```

`<server>` is the address of Log Hub, such as `https://log-hub.example.com`.

- Without a terminal the installer asks nothing. A missing `.claude/` folder is created.
- `?v=<hook version>` makes `npx` load the current installer. Without it, `npx` runs again and again
  the first one it cached for that address.
- `--otel-existing=proxy` keeps an OpenTelemetry collector the user already has: its data is passed
  on to it.
- On Windows the program is `npx.cmd`.
- The installer stops with exit code 1 when the folder is not the root of a git repository. With exit
  code 0, look for `Hooks are fully configured and ready to use.` in the output. If it is missing,
  the output names what does not work on this machine yet, for example no `node` on `PATH`.
- It does not check the API key: a wrong key shows only when no session arrives.
- `--api-key` is visible in the process list of that machine while the command runs. The key is stored
  in `.artisyn/config/log-hub.local.json`, which git ignores.
- To update the hooks later, or after the key was rotated, run the same command again.

A session belongs to a repository by the address of the git remote `origin`. It is the address to use
for `repoUrl`; its different forms, such as `git@host:path` and `https://host/path.git`, are the same
repository.

## What is left to the person

The platform cannot do these steps, so guide people through them:

| Step | When | Without it |
|---|---|---|
| Start a new Claude Code session in the repository, in a terminal or an IDE, and **trust the folder** when Claude Code asks | after the installation; a session that is already open does not load the hooks | the hooks do not run |
| **First sign-in** to Log Hub | only if the person wants to open Log Hub; uploads do not need it | sessions are collected, but the person does not see them |
| Accept the **data-collection notice** | at the first sign-in | the person cannot use the UI |
| Acknowledge the **team disclosure** | at the sign-in, only if the platform has not passed it | the others in a `restricted` team do not see the person's sessions |

How a user created through M2M signs in for the first time, always to this same account:

| `authMode` | First sign-in |
|---|---|
| `none`, `azure-oauth`, `cognito-oauth` | The normal sign-in finds the account by its email address |
| `strict-managed`, `password-confirm` | The emailed set-password link (`sendSetPasswordEmail`), or "Forgot password?" |
| `password` with mail (SMTP) configured | The same |
| `password` without mail | A link that an admin of Log Hub makes in **Admin → Users → Reset Password** and hands to the person. The platform cannot get one |

## API reference

### Rules for every call

- Base path: `/api/m2m/v1`. The token goes into the header `X-LogHub-M2M-Token`; no other place is
  read.
- Bodies are JSON, at most 512,000 bytes. Unknown fields are ignored. Ids are numbers. Times in
  answers are ISO 8601 strings in UTC.
- A create answers **201**; `disable`, `enable` and every `DELETE` answer **204** without a body;
  everything else answers **200**.
- An update equal to the stored values succeeds, changes nothing and is not logged.
- A change and its log record are stored together, or neither is.

**Paged lists** (teams, members, repositories, users, API keys) return
`{ "items": [...], "nextCursor": "..." }`. `limit` is 1 to 200, 50 by default. Pass `nextCursor` as
`cursor` to get the next page; it is `null` on the last one. Budgets and secret patterns are not
paged.

**Compatibility.** Within `v1`, no route, field or error code is removed or changes its meaning. New
routes, request fields, answer fields and error codes may be added, so ignore fields you do not know.
A breaking change would get a new base path.

### Errors

An error answer is `{ "statusCode", "error", "message" }`. `error` is a stable code; `message` is
text for people and may change.

These can come from every route:

| Status | `error` | Meaning |
|---|---|---|
| 400 | `validation_failed` | A field, id, `limit` or `cursor` is missing or not valid; `message` names it |
| 401 | `m2m_token_invalid` | The token is missing or wrong |
| 403 | `m2m_disabled` | An admin has turned the M2M API off |
| 404 | `m2m_not_configured` | The server has no `M2M_TOKEN_HASHES` |
| 404 | `route_not_found` | There is no such route |
| 413 | `payload_too_large` | The body is too large |
| 429 | `m2m_throttled` | Too many wrong tokens from this address: more than 30 in 10 minutes by default. Wait the seconds in the header `Retry-After`. A valid token is never throttled |
| 500 | `internal_server_error` | The server failed; nothing was changed |

The errors of a single route are listed with it. A 409 marked "+ `existing`" carries the object that
is already there in the field `existing`.

### Objects

**Team**

| Field | Meaning |
|---|---|
| `id` | |
| `name` | Unique on the server; case matters |
| `ownerId`, `ownerEmail` | The owner, who is also a member |
| `accessMode` | `restricted`: a plain member sees only their own sessions; the owner, managers and ADLC trainers see those of members who acknowledged the disclosure. `transparent`: every member sees all sessions |
| `createdAt` | |

**Member**

| Field | Meaning |
|---|---|
| `userId`, `email` | |
| `isOwner` | A team has exactly one owner |
| `canInvite` | May invite people |
| `isManager` | Manages the team as the owner does, except for deleting it and transferring its ownership |
| `isAdlcTrainer` | Sees the sessions of a `restricted` team's members, but no analytics |
| `disclosureAcknowledgedAt` | `null` until the disclosure is acknowledged |
| `joinedAt` | |

**Team repository** — the link of a repository to a team

| Field | Meaning |
|---|---|
| `id` | Id of the link; the same repository has another id in another team |
| `teamId` | |
| `repoUrl` | Stored form, `https://<host>/<path>` without credentials and `.git` |
| `addedAt` | |
| `recomputePending` | The server is still recalculating the team's statistics of this repository |

**User**

| Field | Meaning |
|---|---|
| `id`, `email` | The email is stored in lower case |
| `role` | `admin` or `user` |
| `displayName` | From the identity provider, or `null` |
| `createdAt` | |
| `disabledAt` | `null` while the user is enabled |
| `passwordSet` | |
| `imported` | The account was made by an import of sessions, and the person has not set a password yet |

**API key**

| Field | Meaning |
|---|---|
| `id` | A rotated key gets a new one |
| `name` | Unique among the user's keys |
| `slug` | The first 6 characters of the key, to recognise it |
| `createdAt` | Time it was issued or last rotated |
| `expiresAt` | `null` when it never expires |
| `key` | The value. Only in the answer to issue and rotate |

**User repository**: `id`, `repoUrl` (stored form). Every user has their own entry for the same
address.

### Status

| Route | Answer |
|---|---|
| `GET /status` | `{ version, authMode, apiVersion: 1, tokenId }`. `version` is the Log Hub version; `authMode` is `none`, `password`, `password-confirm`, `azure-oauth`, `strict-managed` or `cognito-oauth` |

### Teams

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET /teams` | query `name?` (exact), `limit?`, `cursor?` | list of Team | |
| `GET /teams/:teamId` | | Team | 404 `team_not_found` |
| `POST /teams` | `name` (at most 500 characters), `ownerEmail` (an existing user), `accessMode?` (`restricted` by default) | Team | 404 `user_not_found`; 409 `team_exists` + `existing` |
| `PATCH /teams/:teamId` | `name?`, `accessMode?`; at least one | Team | 404 `team_not_found`; 409 `team_exists` + `existing`; 409 `team_has_members`: a team with members besides its owner cannot become `transparent` |
| `POST /teams/:teamId/transfer-ownership` | `ownerEmail` (a current member) | Team, status 200. The previous owner stays a member | 404 `team_not_found`, `user_not_found`; 409 `new_owner_not_member` |
| `DELETE /teams/:teamId` | | 204. Memberships, links, budgets and settings of the team are deleted; accounts, repositories and sessions stay | 404 `team_not_found` |

### Members

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET /teams/:teamId/members` | query `limit?`, `cursor?` | list of Member, the owner included | 404 `team_not_found` |
| `POST /teams/:teamId/members` | `email` (an existing user), `canInvite?`, `isManager?`, `isAdlcTrainer?` (all `false` by default), `acknowledgedAccessMode?` (`restricted` or `transparent`) | Member. No invitation has to be accepted | 404 `team_not_found`, `user_not_found`; 409 `member_exists` + `existing`; 409 `access_mode_mismatch` |
| `PATCH /teams/:teamId/members/:userId` | `canInvite?`, `isManager?`, `isAdlcTrainer?`, `acknowledgedAccessMode?`; at least one | Member | 404 `team_not_found`, `member_not_found`; 409 `access_mode_mismatch` |
| `DELETE /teams/:teamId/members/:userId` | | 204. The team no longer sees the person's sessions; nothing is deleted | 404 `team_not_found`, `member_not_found`; 409 `owner_cannot_be_removed` |

### Team repositories

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET /teams/:teamId/repositories` | query `limit?`, `cursor?` | list of Team repository | 404 `team_not_found` |
| `POST /teams/:teamId/repositories` | `repoUrl`: `https://…`, `http://…`, `ssh://…` or `git@host:path`, at most 2000 characters | Team repository; 201 for a new link, 200 for an existing one | 400 `repo_url_not_remote`: a local path or another address without a git remote; 404 `team_not_found` |
| `DELETE /teams/:teamId/repositories/:id` | | 204. The team's settings, session rules and budgets for the repository are deleted; sessions stay | 404 `team_not_found`, `repository_not_found` |

### Users

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET /users` | query `email?` (exact, any case), `limit?`, `cursor?` | list of User, disabled ones included | |
| `GET /users/:userId` | | User | 404 `user_not_found` |
| `POST /users` | `email`, `sendSetPasswordEmail?` (`false` by default) | User with `emailDelivery` | 403 `email_domain_not_allowed`; 409 `user_exists` + `existing`; 409 `no_admin_yet` |
| `POST /users/:userId/disable` | | 204 | 404 `user_not_found`; 409 `last_active_admin` |
| `POST /users/:userId/enable` | | 204 | 404 `user_not_found` |

- `emailDelivery` is `sent`, `failed` (the account exists, but the email did not go out),
  `not_available` (this server sends no mail in its auth mode) or `null` (not requested).
- A new user always has the role `user`. An admin of Log Hub makes someone an admin or changes an
  email address, in **Admin → Users**; there is no M2M route for either.
- There is no route that returns a password link: whoever has one signs in as that person. With
  `sendSetPasswordEmail` Log Hub emails it to the person's own mailbox; the platform never sees it.
- A disabled user can neither sign in nor upload. Nothing is deleted, and `enable` restores both.

### API keys

The key a user's hooks upload with. Sign-in tokens of the VS Code extension are not visible here and
cannot be issued.

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET /users/:userId/api-keys` | query `limit?`, `cursor?` | list of API key, expired ones included, never with `key` | 404 `user_not_found` |
| `POST /users/:userId/api-keys` | `name` (at most 1000 characters), `expiresAt?` (ISO 8601 with a time zone; never expires by default), `kind?` (only `hook`) | API key with `key` | 400 `expiry_in_past`; 404 `user_not_found`; 409 `api_key_exists` + `existing`; 409 `api_key_name_reserved`: a VS Code sign-in token has this name |
| `POST /users/:userId/api-keys/:keyId/rotate` | `expiresAt?`: the old expiry stays when it is absent; `null` means never | API key with a new `id` and `key`, status 200. The old value stops working at once | 400 `expiry_in_past`, also when the old key has expired and no new `expiresAt` is given; 404 `user_not_found`, `api_key_not_found` |
| `DELETE /users/:userId/api-keys/:keyId` | | 204. Uploaded sessions stay | 404 `user_not_found`, `api_key_not_found` |

### User repositories

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET /users/:userId/repositories` | query `limit?`, `cursor?` | list of User repository | 404 `user_not_found` |
| `POST /users/:userId/repositories` | `repoUrl`, as for a team | User repository; 201 for a new one, 200 for an existing one. The first upload uses this same repository | 400 `repo_url_not_remote`; 404 `user_not_found` |

### Settings

Settings exist for a team, for a team's repository and for a user's own repository. In the tables
below:

| Short form | Path | 404 when not found |
|---|---|---|
| `<team>` | `/teams/:teamId` | `team_not_found` |
| `<team repo>` | `/teams/:teamId/repositories/:id` | `team_not_found`, `repository_not_found` |
| `<user repo>` | `/users/:userId/repositories/:repoId` | `user_not_found`, `repository_not_found` |

A `PUT` replaces the whole object, so send every field. All invalid settings answer 400
`validation_failed`.

#### Repository settings

| Route | Request | Answer |
|---|---|---|
| `GET <team repo>/settings`, `GET <user repo>/settings` | | Settings |
| `PUT <team repo>/settings`, `PUT <user repo>/settings` | `{ "config": Config }`, or `{ "config": null }` to delete the stored ones | Settings |

**Settings**: `effectiveConfig` (the Config in force), `teamConfig` and `userConfig` (the stored ones,
or `null`), `teamId` (the team the answer is about, or `null`), `canEditTeamConfig`. For a team
repository `userConfig` is always `null` and `canEditTeamConfig` always `true`.

**Config**

| Field | Meaning |
|---|---|
| `fileCategories` | Required. At most 20 of `{ name, patterns }`: `name` is unique, at most 64 characters; `patterns` are one or more JavaScript regular expressions for the path from the repository root. The first category that matches a file wins |
| `highCacheCreationThreshold?` | Tokens per turn from which cache creation counts as high: a whole number from 1000 to 10000000; 25000 when absent |
| `turnEndCostAdvisor?` | `{ enabled, minSessionCostUsd? }`; off when absent |
| `sessionAttribution?` | `{ enabled, attributes }` with at most 12 of `{ key, label, type, prompt }`. `key` is 1 to 32 characters `a-z`, `0-9`, `_`, starting with a letter; `label` has at most 60 characters, `prompt` at most 1000; `type` is `string`, `string[]`, `boolean` or `number`. It takes effect only for a team repository |

After a change for a team repository the statistics are recalculated in the background; see
`recomputePending`. For a user's repository the answer comes only after that, which can take long
when there are many sessions.

#### Session rules

Which sessions of a team's repository the team sees, by the OpenTelemetry tags of the sessions. The rules
apply to every member of the team, its owner included. A user's own view of the repository is not
affected.

| Route | Request | Answer |
|---|---|---|
| `GET <team repo>/session-rules` | | Session rules |
| `PUT <team repo>/session-rules` | `{ defaultPolicy, rules }` | Session rules |

- `defaultPolicy` is `allow` (the team sees every session, except those a rule matches; this is the
  state of a new link) or `deny` (it sees only the sessions a rule matches). A session matches when any
  rule matches it. Sessions without tags follow the policy, unless a rule asks for a missing tag, such
  as `not env=dev`.
- `rules` is the complete list, at most 200 of `{ "expression": "env=stand and not team.name=payments" }`.
  An empty list leaves only the policy.
- `expression`: `key=value`, or `key=*` for any value, combined with `and`, `or`, `not` and
  parentheses; `not` binds first, then `and`, then `or`. Keys and values are compared exactly. A key or
  value with characters other than letters, digits and `. _ - / :` goes in double quotes, with `\"`
  and `\\` for a quote and a backslash. At most 10000 characters and 100 levels of nesting.
- A session keeps at most 500 tags; one over that limit is not stored and cannot match.
- **Session rules**: `defaultPolicy`, `rules` with the `id` of each rule, and `status`. A change gives all
  rules new ids; an equal policy with equal rules changes nothing.
- `status` is `applying` while the server checks the existing sessions after a change. Until then the
  team does not see the sessions that are not checked yet, so its view starts empty and fills up.
  `applied` means done, `failed` that the check failed; the server retries it by itself.
- A 400 for an invalid expression also has `ruleIndex`, its place in `rules`, and `position`, the
  character, both counted from 0.

Example:

```json
{
  "defaultPolicy": "deny",
  "rules": [{ "expression": "env=stand and not variant=v2" }]
}
```

#### Tool monitoring

Which command-line tools are recorded in detail.

| Route | Request | Answer |
|---|---|---|
| `GET <team repo>/tool-monitoring`, `GET <user repo>/tool-monitoring` | | Tool monitoring |
| `PUT <team repo>/tool-monitoring`, `PUT <user repo>/tool-monitoring` | `{ paused, tools }` | Tool monitoring |

- `tools` has at most 100 of `{ name, enabled, capture }`. `name` is unique, any case; `capture` is
  `full` (arguments and output) or `meta` (only facts such as time and exit code).
- `paused: true` stops all monitoring for the people the list applies to.
- **Tool monitoring**: `level` (`team` or `personal`), `canEdit` (always `true`), `paused`, `tools`
  and `denylist`, the names that are refused. In the answer each tool also has `levels`: where it is
  enabled for the owner of the team or repository.
- A 400 also has `field`, such as `tools[2].name`, and `code`, such as `duplicate`.

#### Budgets

`<budgets>` is `<team>/budgets` (all repositories of the team), `<team repo>/budgets` or
`<user repo>/budgets`.

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET <budgets>` | | `{ budgets: [Budget], canManage: true }` | |
| `POST <budgets>` | Budget body | Budget | 409 `budget_exists` + `existing`: there is one for this period |
| `PUT <budgets>/:budgetId` | Budget body | Budget | 404 `budget_not_found`; 409 `budget_exists` + `existing` |
| `DELETE <budgets>/:budgetId` | | 204 | 404 `budget_not_found` |

- **Budget body**: `period` (`day`, `week` or `month`), `amountUsd` (more than 0, at most 1000000, at
  most 2 decimals), `timeZone` (IANA, such as `Europe/Berlin`), `thresholds?` (1 to 10 different whole
  percentages from 1 to 200; `[75, 90, 100]` when absent, also in a `PUT`).
- **Budget**: `id`, `scopeKind` (`team`, `team-repo` or `repo`), `period`, `amountMicros` (millionths
  of a dollar), `thresholds`, `timeZone`, `label`, `currentPeriod` (`{ start, end }`), `createdAt`,
  `updatedAt`. The money spent is never included.

#### Secret patterns

Own patterns for the scan that looks for secrets in transcripts. `<patterns>` is
`<team>/secret-patterns` or `<user repo>/secret-patterns`. A change makes the server scan the
transcripts concerned again.

| Route | Request | Answer | Errors |
|---|---|---|---|
| `GET <team>/secret-patterns` | | `{ version, patterns: [Pattern] }` | |
| `GET <user repo>/secret-patterns` | | `{ canEdit, patterns: [Pattern], teamPatterns }`. `teamPatterns` are those of the user's teams: `teamId`, `teamName`, `name`, `regex`, `severity`, `disabledReason` | |
| `POST <patterns>` | Pattern body | `{ id, version }` for a team, `{ id }` for a repository | 409 `pattern_exists` + `existing` |
| `PUT <patterns>/:patternId` | Pattern body | as for `POST` | 404 `pattern_not_found`; 409 `pattern_exists` + `existing` |
| `DELETE <patterns>/:patternId` | | 204 | 404 `pattern_not_found` |

- **Pattern body**: `name` (at most 120 characters), `regex` (JavaScript, at most 1000 characters,
  without backreferences and nested quantifiers such as `(a+)+`), `severity` (`critical`, `high`,
  `medium`, `low` or `info`), `examplesMatch` (1 to 50 texts in which it must find a secret),
  `examplesNoMatch?` (up to 50 texts in which it must not). An example has at most 2000 characters.
  Use made-up values, never a real secret.
- **Pattern**: the fields of the body with `id`, `disabledReason` (`time-limit` when the scan turned
  it off because it was too slow, else `null`; saving it turns it on again) and `updatedAt`.
- A 400 for a regular expression that is refused or an example that does not behave as stated also has
  `results`: `{ example, expected, matched, mask }` for each example that was run.

#### Secret files and public repositories

Only for a user's own repository.

| Route | Request | Answer |
|---|---|---|
| `GET <user repo>/secret-files` | | Secret files |
| `PUT <user repo>/secret-files` | `{ patterns }`: at most 200 globs such as `config/*.pem`, or `Read(…)` rules of Claude Code, at most 500 characters each | Secret files |
| `DELETE <user repo>/secret-files` | | 204. The default list applies again |
| `PUT <user repo>/secret-visibility` | `{ isPublic }`: `true`, `false`, or `null` to leave it to the server's own check | Secret files |

**Secret files**: `patterns`; `source` (`custom`: the saved list, `deny-rules`: taken from the
`Read(…)` deny rules of the project's Claude Code settings, `none`: no list); `visibility` with
`kind` (`remote` or `local`), `display`, `isPublic` (`null` when unknown), `source` (`manual`, `probe`
or `null`) and `probe` (`{ visibility, reason, checkedAt }` or `null`); `canEdit`.
