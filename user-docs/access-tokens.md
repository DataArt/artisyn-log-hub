# Access tokens and the API

With a personal access token your own scripts, or an AI agent, can read your Log Hub data over its
API: repositories, sessions and their logs, cost and usage reports, budgets, OpenTelemetry data and
secret audits.

- **A token only reads.** It cannot change, upload or delete anything, and cannot manage accounts,
  API keys, tokens or the admin panel.
- **It acts as you.** It sees what you see in Log Hub, including the full logs of your sessions and
  what your team roles let you see. The admin role adds nothing.
- **It is not the API key of the hook.** The hook uploads with an [API key](connect-repository.md); a
  token cannot replace it, and an API key cannot read.

## Create a token

Access tokens are off until an admin turns them on for the server and allows them for you. While they
are not available, the page says so. Ask your admin; the steps are in
[Manage access tokens](access-tokens-admin.md).

1. Open **API Keys** and select the **Access Tokens** tab.
2. Enter a name that tells you later what the token is for, such as `Weekly cost report`.
3. Choose the day on which it expires. If the admin set a maximum lifetime, the page shows it.
   **No expiry** is offered only when there is no maximum.
4. Click **Create** and copy the token. It starts with `lhp_` and **is shown only once**. If you lose
   it, revoke it and create a new one.

Keep a token like a password. Whoever has it can read your sessions, with all prompts and code in
them. Do not put it into a repository, a command line or a chat with an AI assistant: the hook uploads
the chat to Log Hub.

## Use a token

Send it in the `Authorization` header of every request. This Node.js script lists your repositories.
It reads the token from a file, so the token appears in no command:

```js
const fs = require('node:fs');

const token = fs.readFileSync('loghub-token.txt', 'utf8').trim();

async function main() {
  const res = await fetch('https://loghub.example.com/api/v1/repositories', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  console.log(await res.json());
}

main();
```

## API reference

The [API reference](#/api-reference) on your Log Hub server lists every route a token can read, with
its parameters, the fields of the answer and an example. It needs no sign-in and no internet access.
You can also open it from the **Access Tokens** tab, or at `/#/api-reference` of your Log Hub address.
The same reference as an OpenAPI 3.1 document, for tools, is at `/openapi/v1.json`.

**Compatibility.** The version of the API is 1, as in the path `/api/v1/`. Within it, a documented
route or field is not removed or changed incompatibly. New routes, parameters and fields can appear,
so a script should ignore fields it does not know. Routes that are not in the reference refuse a token
and can change at any time.

## Let Claude Code answer questions about your data

The Log Hub hook, version 5.3.0 or newer, installs a Claude Code skill. Ask Claude, for example, "how
many sessions did I have in December?" or "connect to Log Hub". Claude checks whether tokens are
available, names the file to paste your token into, reads the API reference of your server and answers
with a small script.

Paste the token only into that file, never into the chat. Details are in
[Direct access to Log Hub](../hook/INSTALL_HOOK.md#direct-access-to-log-hub-the-loghub-api-skill).

## Revoke a token

Click the bin icon next to the token. It stops working with the next request and cannot be restored.
Revoke a token at once when it may have leaked, and when you no longer need it. This also works while
tokens are turned off.

A revoked or expired token stays in the list for as long as the server keeps sessions (30 days by
default) and is then deleted. **Last used** can be up to a minute late.

## When a request is refused

The answer has a JSON body with a code in `error`:

| Status and code | Meaning | What to do |
|---|---|---|
| 401 `pat_invalid` | The server does not know the token, or your account is disabled | Check that you copied the whole token |
| 401 `pat_expired` | It has expired. An admin can also shorten the lifetime of existing tokens | Create a new token |
| 401 `pat_revoked` | You or an admin revoked it | Create a new token |
| 401 `pat_disabled` | Tokens are turned off for the whole server | Ask your admin. The token works again when they are turned on |
| 401 `pat_user_not_allowed` | Tokens are not allowed for you | Ask your admin. The token works again when you are allowed |
| 403 `pat_read_only` | The request would change something | Use the web app |
| 403 `pat_route_not_allowed` | A token cannot read this route | Use only routes of the API reference |
| 429 `pat_throttled` | Too many requests with wrong tokens came from your address | Wait the seconds in the `Retry-After` header, then use a valid token |
| 429 `pat_too_many_requests` | The server is answering too many token requests at once | Wait the seconds in the `Retry-After` header and send fewer at a time |

A `404` can also mean that the data exists but you may not see it.
