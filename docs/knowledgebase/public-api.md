---
type: "Architecture Guide"
title: "Public API and Personal Access Tokens"
description: "The read-only public API that personal access tokens (PATs) open: the @PatReadable access rule, how a PAT request is checked, how to add a route, the OpenAPI generator (npm run build:openapi) and its build paths, the compatibility rule within v1, and where tokens, usage and settings live."
tags:
  - api
  - auth
  - openapi
  - build
generated: { by: "claude-code", at: "2026-12-24T02:10:00+04:00" }
---

# Public API and Personal Access Tokens

A user's script or agent reads the existing `/api/v1` routes with a personal access token (PAT,
`Authorization: Bearer lhp_…`). There are no separate API routes: the public API is the set of GET
handlers marked `@PatReadable`. Server code: `server/src/pat/`. User docs: `user-docs/access-tokens.md`,
`user-docs/access-tokens-admin.md`.

## Access rule

**A PAT reads exactly the handlers that have `@PatReadable`, and the OpenAPI document lists exactly the
same ones.** `PatAccessGuard` is global and refuses a request with `req.pat` in this order:

1. method other than GET / HEAD → 403 `pat_read_only`;
2. handler without the marker → 403 `pat_route_not_allowed`.

So a new route is closed until someone marks it. After the guard, a PAT request is its owner's request:
the same ownership, team and role checks as with a cookie
([Access-control rules](server-endpoint-map.md#access-control-rules)).

**Never mark** a route that changes anything, returns a credential (API-key or PAT lists), or is under
`/api/v1/admin/*`. Two session routes are left out on purpose: `…/sessions/:sessionId/logs` (legacy
format) and `…/logs/delta` (internal to the UI); a PAT reads the same logs through `…/logs/parts`. The
import status routes are out too, because a PAT cannot start an import.

## How a request is checked

`PatMiddleware` runs after session/passport and before `VscodeBearerMiddleware`, on every route except
the hook routes (`LOG_INGEST_ROUTES`, `HOOK_API_ROUTES`) and M2M. It acts on every Bearer value that
starts with `lhp_`, malformed ones included.

- **The PAT wins over a session cookie** in the same request. Otherwise a write would pass on the cookie.
- **A bad PAT is answered at once**, on public routes too. 401 codes, in the order they are checked:
  `pat_invalid` (unknown, or the owner is disabled or unproven in `strict-managed`), `pat_revoked`,
  `pat_expired`, `pat_disabled`, `pat_user_not_allowed`. All but the first are sent only after the
  secret has matched.
- **Nothing that can change is cached.** Each request reads token, owner and settings in one query, so a
  revocation or a switch works at once in every worker. Only the result of the argon2 comparison is
  remembered.
- **Failed attempts** use their own `ApiKeyFailThrottle` (limit `API_KEY_FAIL_LIMIT`), so a bad PAT never
  blocks hook keys from the same address: 429 `pat_throttled`, only for unknown tokens.
- **Concurrency:** `PAT_MAX_CONCURRENT_REQUESTS` slots per worker, held until the response ends: 429
  `pat_too_many_requests`. Log streams also share `LogStreamLimiter` with the UI: PATs hold at most
  `max(1, permits − 1)` permits and wait behind UI requests.
- **Managing tokens** needs the cookie session: `CookieSessionGuard` refuses a VS Code token on
  `/api/v1/personal-access-tokens`, and `PatAccessGuard` refuses a PAT.

## Token, settings, usage

- **Value:** `lhp_` + a format-2 API-key body (`<slug6>-<26>-<26>`), hashed like an API key. Shown once.
- **Expiry is computed, never stored** (`effectivePatExpiry`): the earlier of `expires_at` and
  `created_at` + the maximum in force. Raising the maximum revives a token.
- **Settings:** `server_settings` key `pat`, read through `PatPolicyService.current()`, which applies
  `PAT_ENABLED=false` and `PAT_MAX_LIFETIME_DAYS`. An invalid `PAT_MAX_LIFETIME_DAYS` stops the server
  at startup. Each user also needs `users.pat_allowed`.
- **Usage:** `PatUsageService` counts in memory and adds to `pat_usage_hourly` and `last_used_at` every
  30 s and at shutdown. Refused = the PAT rules answered 401, 403 or 429. Unknown tokens are only
  throttled, not counted.
- **Log:** one `PatRequest` line per request with a known token; no query string, no token.
- **Retention:** [data-retention.md](data-retention.md#personal-access-tokens). Tables:
  [db-tables.md](db-tables.md#personal_access_tokens-pat_usage_hourly).
- **`GET /health/version`** has the capability `pat-1` and `pat.enabled` (up to 10 s late), which the
  hook's helper reads.

## Logs in blocks

A transcript can be larger than a script wants in memory, so the parts API also works block by block:

- `…/logs/parts` lists `blocks: { rev, lines, bytes }[]` for each log. The field is absent while the
  log has not moved to block storage; read the whole part then.
- `…/logs/parts/:partSessionId/:logType?block=<n>` returns the lines of one block (0-based) with
  `ETag: "<rev>"`. When the ETag differs from the `rev` in hand, the log has changed: read the list again.
- Without `block` the answer is the whole log, as before.

Both are optional additions, so v1 stays compatible. Contract and server side:
[session-log-view.md](session-log-view.md); how a body is split:
[algorithms/log-body-blocks.md](algorithms/log-body-blocks.md).

## Add a route to the public API

A published route cannot be taken back within v1, so mark one only when a script needs it.

1. Check that the handler is a GET, changes nothing and returns no secret.
2. Add `@PatReadable({ summary, tag, example })`. All values must be constants, because the generator
   reads the source and does not run it. A new group needs an entry in `PatReadableTag` and `API_TAGS`.
   Also give:
   - `query`, when the handler takes the whole query object (`@Query()` without a name);
   - `response`, when it writes the response itself (`@Res()`);
   - `operationId`, when another marked handler has the same method name.
3. Write JSDoc on the handler and on every field of the response type. The quality rule is in
   `.claude/rules/server.md`, "API descriptions (OpenAPI)".
4. Parameters: the shared text by name is in `server/src/pat/api-parameters.ts`. Where the meaning
   differs, override it with `@param` or `query`.
5. Raise the minor number of `API_INFO.version` in `server/src/pat/api-reference.ts`.
6. Run `npm run build:openapi`. It lists every missing text with the place to fix.
7. Add or extend the contract row (`server/test/contract/registry/`).

## The generator

`npm run build:openapi` = `node scripts/openapi/generate-openapi.js [--out <file>] [--check]` writes
`client/public/openapi/v1.json` (gitignored, never edit it). The server serves it as the static, public
file `/openapi/v1.json`; the page `#/api-reference` only renders it, so both work offline.

- It reads the controllers with the TypeScript compiler API, so it needs `server/node_modules`, but no
  running server and no DB. `static-value.js` evaluates the constants, `type-schema.js` turns the
  response types into JSON Schema.
- **Everything comes from the code:** paths, parameters and types from the handlers, texts from JSDoc,
  the marker and `server/src/pat/api-reference.ts` / `api-parameters.ts`.
- **It is strict.** A missing description or example, a repeated operation id, or a type JSON Schema
  cannot express ends with exit 1 and writes nothing. Fix the code; never weaken the check.

It runs wherever the client is built, because the file must exist before Vite copies `client/public/`:

| Path | Where |
|---|---|
| `bun run dev` / `bun run build` | client `predev` / `prebuild` |
| `npm run build`, `npm run build:serial` | the `build:openapi` step, next to `build:help` |
| Docker image | stage `client-build`, with the server sources and dependencies from the stage `server-deps` |
| Scenario stands | `build-stand.mjs`; `dev-stand.mjs` at start and after every server build |
| CI (`checks.yml`) | `--check` |

## Compatibility rule

External scripts and installed hooks depend on this API and are updated late.

- **Within v1, a documented route, parameter or field is not removed, renamed or changed
  incompatibly.** That includes its type, unit, meaning and default, and whether it can be `null`.
- **Additions are allowed** and raise the minor number of `API_INFO.version`. Clients are told to ignore
  unknown fields.
- An incompatible change needs a new route next to the old one, or a new major version (`/api/v2/…` and
  its own document).
- Removing `@PatReadable` from a handler is a removal. So is a type change made only for the UI: the UI
  and the public API share the handlers.
- The error codes, the prefix `lhp_`, `/openapi/v1.json`, `#/api-reference` and
  `#/api-keys?tab=access-tokens` are part of the promise.
- Routes outside the document have no such promise.

A short version for users is in `API_INFO.description`.

## The hook's skill

The plugin ships the skill `loghub-api` (`hook/skills/loghub-api/SKILL.md`) and its helper
`pat-connect.js`. The skill lists no routes: the agent searches the OpenAPI document of the user's own
server with the helper's `routes` and `describe`. So a good description is also what makes the agent's
answers right: it has to say what is counted, what is left out and what is approximate, because the
reader has no server code to look at. The skill explains only words that need no route, such as "how
long". Files and commands:
[hook-installation.md](hook-installation.md#the-loghub-api-skill-and-its-token-file-hook-530).
