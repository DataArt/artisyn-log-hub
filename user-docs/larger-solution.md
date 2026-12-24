# Log Hub as part of a larger solution

You run a platform of your own, for example a developer portal or an internal AI toolkit, and want
Log Hub to be one of its modules. The people who use the platform should not have to learn Log Hub,
create accounts or copy keys. The platform does that for them, over the **M2M API** (machine to
machine).

## How it fits together

```text diagram=larger-solution
 Your platform                                            Log Hub
┌───────────────────────────┐                      ┌───────────────────────────┐
│ Platform server           │  M2M token           │ M2M API  /api/m2m/v1      │
│ holds the M2M token       ├─────────────────────►│ users, teams, API keys,   │
│                           │  sets things up      │ repositories, settings    │
└─────────────┬─────────────┘                      └─────────────▲─────────────┘
              │ the user's own API key                           │
              ▼                                                  │
┌───────────────────────────┐                                    │
│ User's machine            │  sessions, with the API key        │
│ platform CLI + hook       ├────────────────────────────────────┘
└───────────────────────────┘
```

| Part | What it does | What it holds |
|---|---|---|
| The platform's server | Creates users and teams, links repositories, issues API keys, changes settings | The M2M token |
| The platform's CLI on the user's machine | Gets the user's API key from the platform's server and installs the hook into a repository | Only that user's API key |
| The Log Hub hook | Uploads the Claude Code sessions of the repository | The same API key |
| Log Hub | Stores and shows the sessions; logs every change the platform makes | Only the hash of the token |

## What the platform can automate

- **People:** create accounts by email before the first sign-in, disable and enable them.
- **Teams:** create teams, add members without an invitation, set roles and the access mode.
- **Repositories:** link a repository to a team before anyone has uploaded a session.
- **Keys:** issue, rotate and revoke the API keys of the hook.
- **Settings:** repository settings, tool monitoring, budgets, secret patterns and secret files.
- **The hook:** the installer runs without a terminal and asks nothing.

## Set it up

1. **The admin of Log Hub** generates a token, puts its hash into the server's `.env` and gives the
   token to the platform's server: [Connect a larger platform](m2m-api.md#turn-it-on).
2. **The platform's server** creates the user, the team, the repository link and the API key. The
   calls and their order are in
   [Set up a user from nothing](../m2m/README.md#set-up-a-user-from-nothing). The same script can run
   again at any time: what exists is not created twice.
3. **The platform's CLI** runs the hook installer in the repository with that API key:
   [Install the hooks](../m2m/README.md#install-the-hooks).
4. **The person** starts a new Claude Code session and trusts the folder. The session appears in the
   team.

## What people still do themselves

Some steps belong to the person, and the platform can only guide them:

- trust the folder when Claude Code asks;
- sign in to Log Hub, if they want to look at their sessions there. How the first sign-in works
  depends on the [authentication mode](authentication-modes.md). With single sign-on it is the normal
  sign-in; otherwise the person sets a password through a link that Log Hub emails to them. Without
  a mail server an admin of Log Hub creates that link and hands it over; the platform cannot;
- accept the data-collection notice at the first sign-in.

**Tell people what is collected before you install the hook for them.** Log Hub stores complete
Claude Code transcripts, see [What is collected](data-collection.md#what-is-collected). Collecting
the consent is the platform's responsibility:
[Consent](../m2m/README.md#consent-is-the-platforms-responsibility).

## Keep it safe

- The M2M token manages every team and user of Log Hub. Keep it only on the platform's server, never
  on a user's machine, and call Log Hub over HTTPS.
- No M2M route returns sessions, prompts, analytics or a password link, makes someone an admin or
  changes an email address.
- An admin sees every change under **Admin panel → M2M** and can turn the whole API off there with
  one switch.

Details: [M2M API token](security-hardening.md#38-m2m-api-token).

## Where to read on

| You are | Read |
|---|---|
| The admin of Log Hub | [Connect a larger platform (M2M API)](m2m-api.md) |
| A developer of the platform | [M2M integration guide and API reference](../m2m/README.md) |
| Responsible for security | [Security hardening](security-hardening.md#38-m2m-api-token) and the [responsibility matrix](responsibility-matrix.md) |
