# Manage access tokens

Personal access tokens let people read their Log Hub data with scripts and AI agents. This page is for
admins: who may use tokens, how long they live, how much they are used. What a token can do and how to
create one is in [Access tokens and the API](access-tokens.md).

A token only reads, and it sees what its owner sees. It opens no admin page or admin route, even when
its owner is an admin.

## Turn tokens on

Tokens are off after an installation or an upgrade. Two switches must be on before someone can create
or use one:

1. **For the server:** **Admin panel → Access Tokens**, **Allow personal access tokens on this
   server**.
2. **For each person:** **Admin panel → Users**, the **PATs allowed** switch in the person's row. It is
   off for every user, new ones included.

Both work from the next request, without a restart. Turning a switch off refuses the tokens but does
not revoke them: when it is on again they work again, unless they have expired or were revoked in the
meantime.

## Limit the lifetime

**Maximum lifetime, days** on the same page is 365 at first. An empty field means no maximum, and
people can then create tokens without expiry.

The maximum also applies to existing tokens. A token expires on its own expiry date or when it is older
than the maximum, whichever comes first. So lowering the maximum can end tokens at once. Raising it
again brings them back, as long as they have not been deleted (see [Retention](#retention)).

## Environment variables

Whoever operates the server can set limits that the admin panel cannot exceed. All three are optional;
restart the server after a change.

| Variable | Default | Effect |
|---|---|---|
| `PAT_ENABLED` | — | `false` forces tokens off, and the switch in the admin panel is locked. Any other value has no effect: it does not turn tokens on. |
| `PAT_MAX_LIFETIME_DAYS` | — | Upper bound, in days, for the maximum lifetime. It also applies to existing tokens. A value that is not a positive whole number stops the server at startup. |
| `PAT_MAX_CONCURRENT_REQUESTS` | `1000` | Token requests that each worker process answers at the same time. More get `429`. It protects the server from a runaway script and is not a quota. |

## See and revoke tokens

**Admin panel → Access Tokens → Tokens** lists the tokens of all users: owner, name, created, expires,
last used and status. Filter by user or status. The value of a token is never shown.

**Revoke** ends a token for good, from the next request. An active token marked **user not allowed** is
refused until its owner is allowed again.

Disabling a user stops their tokens too. Deleting a user deletes them.

## See the usage

**Admin panel → Access Tokens → Usage** shows requests per hour and the totals of the last 24 hours, 7
days or 30 days: for all tokens, for one user or for one token.

- **Requests** includes the refused ones.
- **Refused** counts requests with a known token that the token rules refused, for example because it
  has expired, the route is not allowed or too many ran at once.
- Requests with an unknown token belong to no user and are not counted.
- The figures can be up to a minute late.

The server log has one line for every request with a known token: time, token id, user id, method, path
and status, for example `token 12, user 3: GET /api/v1/repositories → 200`. The token itself and the
query parameters are never logged. How long log files are kept is in
[Server settings](server-configuration.md).

## Retention

Everything about tokens follows `SESSION_RETENTION_DAYS` (30 by default); there is no setting of its
own.

- A revoked token is deleted that many days after it was revoked.
- An expired token is deleted that many days after the server noticed that it had expired. So a maximum
  lifetime that you lowered by mistake can be corrected within that time.
- Usage figures older than that are deleted, so the chart cannot reach back further.

## If a token has leaked

1. Revoke it: its owner on the **API Keys** page, or you in the list. If you do not know which one it is,
   turn tokens off for that user or the server first.
2. Look at its usage to see when it was used. The server log lines of that time show which paths were
   read.
3. Treat the sessions its owner can see as exposed: they contain prompts, code and tool output. Rotate
   secrets that were in them; the [Secret audit](secret-audit.md) helps to find them.

Security details are in
[Security Hardening & Configuration](security-hardening.md#39-personal-access-tokens).
