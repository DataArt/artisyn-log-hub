# Connect a larger platform (M2M API)

A platform that has its own users can set up Log Hub for them. Its server calls the
machine-to-machine (M2M) API of Log Hub with one token and creates users, teams, API keys and
repositories and changes their settings. Nobody has to click through the admin panel.

This page is for the administrator of Log Hub: how to turn the API on, watch it and turn it off. For
the whole picture start with [Log Hub as part of a larger solution](larger-solution.md). The
[integration guide and API reference](../m2m/README.md) is for the developers of the platform: every
route, the order of the calls for a new user, the hook installer command and the rules for consent.
It is also the file `m2m/README.md` in the release archive `artisyn-log-hub-<version>.zip`.

## What the token can do

The token works for the whole installation, not only for what the platform created.

| It can | It cannot |
|---|---|
| Create, disable and enable users, have a set-password email sent to the person | Make someone an admin, change an email address, delete a user account, or get a password link: the link goes only to the person's own mailbox |
| Issue, rotate and revoke users' API keys for the hook | See or issue sign-in tokens of the VS Code extension |
| Create, change and delete teams, manage their members and link repositories | Read sessions, prompts, logs, analytics or spend: no route returns them |
| Change repository settings, tool monitoring, budgets, secret patterns and secret files, and the [session rules](#session-rules-of-a-team-repository) of a team repository | Accept the data-collection notice for a person |
| | Turn the M2M API on, or call any route outside `/api/m2m/v1` |

The token cannot sign in as anyone, but it is still an admin-level secret. Someone who steals it could
make their own account a manager or the owner of a team and read its sessions, or upload sessions with
a key issued for another person. So keep it as safe as an admin password: only on the platform's server, never on a user's machine.

### Session rules of a team repository

The platform can read and replace the
[session rules](session-rules.md) with which a team sees only
some sessions of a repository. They are the same rules that the team owner edits in Log Hub, and the last
change wins. The same applies as there: sessions without tags follow the default policy, a tag over the
limit of 500 per session cannot match, and after a change the team's view starts empty and fills up while
the rules are applied. The M2M log shows each change with the new policy and the number of rules.

## Turn it on

The API is off until the server has the hash value of a token.

1. Generate a token. The generator is in the folder `m2m/` of the release archive and needs Node.js
   22 or newer:

   ```sh
   node m2m/generate-token.js
   ```

   It prints the token, once, and a line `M2M_TOKEN_HASHES=…`. It stores and sends nothing.
   `m2m/README.md` shows how to run it in the Log Hub image when the host has no Node.js.
2. Give the token to the platform's server, through its secret store.
3. Add the printed line to the `.env` in the install directory and run `docker compose up -d`.

Log Hub keeps only the hash value, from which the token cannot be recovered.

| Variable | Default | Notes |
|---|---|---|
| `M2M_TOKEN_HASHES` | — | Hash values of the accepted tokens, separated by commas. Unset or empty: the M2M API is off. A malformed value stops the server at startup, with a message that names the variable. |
| `M2M_LOG_RETENTION_DAYS` | `365` | How many days the records of the [M2M log](#the-log) are kept. |

**Replace a token** without an outage: put the old and the new hash value into `M2M_TOKEN_HASHES`,
separated by a comma, and restart. Give the platform the new token, then remove the old hash value
and restart again. Several platforms can have one token each.

## The M2M page

**Admin panel → M2M** exists only while a token is configured. It shows:

- the **switch** of the M2M API;
- the ids of the configured tokens. An id is not a secret; the token itself is never shown;
- everything a token can do;
- the log.

### The switch

The switch turns the whole M2M API off and on, for every token. It is on at first. A change works
from the next call, without a restart, and is kept when the server restarts. While it is off, every
M2M call is refused and logged. What the platform has already set up stays, and people keep working
and uploading.

Only an admin can use the switch; the token cannot.

### The log

The newest records come first; **Older** opens earlier ones. The log contains:

- every **change** made with a token: time, address, token id, action and what it was about;
- every **failed call** with a valid token, with its HTTP status. Hover over the result to see the
  error code;
- **refused calls**: a wrong or missing token, too many failed tokens, or the API switched off. Calls
  from one address with the same reason are combined in one record per 10 minutes, for example
  "Wrong token · 14 calls". When very many addresses call, the rest are counted as "other addresses";
- each use of the **switch**, with the admin who used it.

Successful reads and calls that change nothing are not logged. The log never contains a token, an API
key or a password link. It does contain email addresses and the addresses of callers. Records older
than `M2M_LOG_RETENTION_DAYS` are deleted.

A budget that the platform changed shows `M2M` and the token id in the budget's event log, where a
person's email would be.

## If a token has leaked

1. Turn the switch off. All tokens stop working at the next call.
2. Read the log. Look for new team members, managers and owners, and issued or rotated API keys
   that you do not expect, and undo them.
3. Remove the hash value of that token from `.env`, add the one of a new token and run
   `docker compose up -d`.
4. Turn the switch on again.

Security rules, such as limiting the API to the platform's address, are in
[Security Hardening & Configuration](security-hardening.md#38-m2m-api-token).
