---
type: "Architecture Guide"
title: "VS Code Extension ↔ Log Hub API Contract"
description: "Everything the VS Code extension relies on in a Log Hub server and its web client — HTTP routes, /health/version capabilities, framed client routes and query parameters, frame messages — with the compatibility rules between independently versioned extensions and servers, and how scripts/check-vscode-api.js and the vscode-api-compat skill check that both sides still match."
tags:
  - vscode-extension
  - api
  - compatibility
  - contract
generated: { by: "claude-code", at: "2026-12-22T19:00:00+04:00" }
---

# VS Code Extension ↔ Log Hub API Contract

The extension (`vscode-extension/`, see [vscode-extension](vscode-extension.md)) and the server
ship separately and are upgraded separately. The working assumption: **the extension is almost
always up to date** (VS Code updates it on its own), **the server often is not** (an operator
updates it when they get to it, a team server may lag for months). So the main direction is a new
extension against an older Log Hub, down to one from before the extension existed; an old extension
against a new server is the rarer case and is covered by the server never removing anything. This article is the one list of what the
extension uses. The tables below are machine-read by `scripts/check-vscode-api.js` (skill
`vscode-api-compat`): keep their first column in backticks and their shape as it is.

## Versions

- The extension has its **own semver** (`vscode-extension/package.json` `version`, starting at
  `0.0.1`), independent of the Log Hub version. The release builds the `.vsix` with that version
  (`artisyn-log-hub-vscode-<extension version>.vsix` in the release kit); a Log Hub release that
  does not bump it ships the same extension again, and the Marketplace job's `--skip-duplicate`
  makes the publish a no-op.
- Bump the extension version for every extension change that ships. The server never reads it.
- The extension never compares **product** versions to decide what works (`dev` / `local` builds
  have no comparable version). It reads the **VS Code API version** (below) and the
  `capabilities` from `GET /health/version`; a route an older server lacks answers 404, which the
  extension treats as "unknown", never as an error.

### API versions

One integer, `vscodeApi` in `GET /health/version` (`VSCODE_API_VERSION` in
`server/src/health/health.controller.ts`), names the whole set of things the server offers the
extension. Each version adds exactly one capability to the one before; nothing is ever taken away.
The extension knows the same table (`API_LEVELS` and `EXTENSION_API_VERSION` in
`vscode-extension/src/decisions.ts`) and works with **every version from 0 up**:

| API version | Adds capability | Log Hub side |
|---|---|---|
| `0` | — | a Log Hub from before the extension: detected, Install / Update / Open in browser only |
| `1` | `vscode-embed-1` | framed panel, Live, repository lookup |
| `2` | `vscode-remote-1` | remote sign-in (PKCE, Bearer) |
| `3` | `vscode-sessions-1` | framed session list, `panes=0` dead end |

- A server from before `vscodeApi` existed (it lists capabilities only, or nothing): its version is
  the highest level all of whose capabilities, and all lower ones, it lists (`serverApiVersion`,
  rows VX-V*). A malformed `vscodeApi` is ignored the same way.
- A server newer than the extension (`vscodeApi` above `EXTENSION_API_VERSION`): the extension
  uses the levels it knows and ignores the rest — the server never removes an older level.
- The extension decides feature by feature on the capability (`vscode-sessions-1` → Sessions
  view); the number is what the Servers tree shows and what this table, the server constant and the
  extension constant are checked against.
- **Adding to the API:** a new capability, the next row here, `VSCODE_API_VERSION` and
  `EXTENSION_API_VERSION` +1, a new `API_LEVELS` entry, the contract row `F01-health-version` and
  `@S-PLAT-01`. The script fails while any of them disagree.

## Compatibility rules

1. **Server: additive only.** A route, field, capability, client route, query parameter or frame
   message in the tables below is never removed or renamed, and its meaning never changes. A
   changed contract gets a new name (a new route, `vscode-<feature>-2`, a new message type) next
   to the old one, which stays for old extensions.
2. **Extension: tolerate the older server, down to API version 0.** Never drop the fallback for
   an old level because "everyone has updated by now" — servers lag. Every row has a "without it"
   behaviour: a missing
   capability shows a notice with **Open in browser** (and **Update** when a newer release would
   help), a 404 counts as unknown, an unknown frame message is ignored. The extension never frames
   a client route the server has not announced by a capability.
3. **Client: ignore what it does not know.** Unknown embed query parameters are ignored; frame
   messages are posted with `source: 'loghub'` and the parent ignores types it does not know.
4. A new row needs: the server side behind a capability (new or existing), a contract registry row
   for a route, the extension's fallback for a server without it, a step in an existing scenario
   (`@S-VSC-01`, `@S-AUTH-07`, `@S-OTEL-02`, `@TOUR-03`) — and its row here.

## HTTP routes

Caller `extension` = the extension's own requests (Node `fetch`, cookie or Bearer); `authorize
page` = the web client's `#/vscode/authorize` page, part of the same contract.

| Route | Caller | Used for | Since | Without it |
|---|---|---|---|---|
| `GET /api/v1/auth/config` | extension | Detection: a Log Hub answers, its auth mode | first | nothing answers → "Log Hub not found" |
| `GET /health/version` | extension | Version and `capabilities`; install / update wait for it | first | no capabilities → treated as an old server |
| `POST /api/v1/auth/identify` | extension | Mode 1 (`AUTH_MODE=none`, localhost): sign in as the FR-0 email | first | — (`vscode-embed-1` servers have it) |
| `GET /api/v1/auth/me` | extension | Checks a stored Bearer token on each detection | `vscode-remote-1` | — |
| `POST /api/v1/api-keys` | extension | Connect: the folder's hook key `vscode-<folder>` | first | — |
| `DELETE /api/v1/api-keys/:id` | extension | Sign out: revokes the VS Code token | `vscode-remote-1` | token only forgotten locally |
| `GET /api/v1/user-settings` | extension | Whether the data collection notice was accepted (Connect) | first | — |
| `GET /api/v1/otel/live` | extension | The native Live tree | first | Live says Log Hub is too old |
| `GET /api/v1/otel/live/status` | extension | Badge and status bar figures | first | no badge |
| `GET /api/v1/repositories/lookup` | extension | Folder → repository id (Live, Sessions, View Claude Sessions) | `vscode-embed-1` | 404 → repository unknown |
| `POST /api/v1/vscode/auth/token` | extension | FR-12: exchanges the one-time code (PKCE) for the token | `vscode-remote-1` | sign-in offered in the browser only |
| `POST /api/v1/vscode/auth/code` | authorize page | FR-12: the browser page asks for the one-time code | `vscode-remote-1` | — |

## Capabilities

`SERVER_CAPABILITIES` in `server/src/health/health.controller.ts`; the extension's constants are
the `*_CAPABILITY` exports of `vscode-extension/src/decisions.ts`.

| Capability | Promises | Extension without it |
|---|---|---|
| `vscode-embed-1` | The app may be framed by desktop VS Code, honours `X-LogHub-Identify-As` / `as=`, serves `GET /api/v1/repositories/lookup` and `#/embed/live` | panel and Live say the Log Hub is too old (Update / Open in browser) |
| `vscode-remote-1` | `#/vscode/authorize`, `POST /api/v1/vscode/auth/code` / `token`, `Authorization: Bearer` with a `vscode` key, also inside frames (`auth=bearer`) | a Log Hub on another machine is offered in the browser only |
| `vscode-sessions-1` | `#/embed/sessions`; a `panes=0` page shows only itself (no top nav, left nav, repository header, tab bar) and cannot be left | Sessions view says the Log Hub is too old, Open in browser opens the repository page |

## Client routes and parameters

Framed in the extension's webviews (`<url>/#<route>?embed=vscode&as=<email>` or `&auth=bearer`)
or opened in the browser.

| Client route | Where | Parameters | Capability |
|---|---|---|---|
| `/embed/live` | Live node in the panel | `live=<node key>`, `tree=0` | `vscode-embed-1` |
| `/embed/sessions` | Sessions view | `repo=<id>` and `name=<folder>`, repeated | `vscode-sessions-1` |
| `/repos/:repoId` | a session in the panel; View Claude Sessions | `session=<id>`, `panes=0`, `mtab=otel` | `vscode-embed-1` (`panes=0` dead end: `vscode-sessions-1`) |
| `/main` | Open Log Hub panel | — | `vscode-embed-1` |
| `/vscode/authorize` | the browser (never framed) | `challenge`, `redirect`, `state`, `client` | `vscode-remote-1` |

Embed parameters on every framed route: `embed=vscode`, then `as=<email>` (Mode 1) or
`auth=bearer` (the token comes by message, never in the URL).

## Frame messages

| Message | Direction | Meaning |
|---|---|---|
| `ready` | frame → extension | The SPA booted (the host drops its "did not load" notice) |
| `open` | frame → extension | `{path}`: open this route in the panel (a route path only) |
| `selection` | frame → extension | `{repoId}`: repository of the node or list shown (View Claude Sessions) |
| `auth-request` | frame → extension | A Bearer frame asks for its token |
| `auth` | extension → frame | `{token}` (`source: 'loghub-host'`), posted to the frame's origin only |

Frame → extension messages carry `source: 'loghub'`; the client builds them in
`client/src/viewer/lib/embed-mode.ts`, the extension parses them in `vscode-extension/src/embed.ts`
(`parseEmbedMessage`) and `src/webview/frame-host.ts`.

## Checking it

- `node scripts/check-vscode-api.js` (skill `vscode-api-compat`) checks the tables against the code:
  every `/api/v1/…` / `/health/…` path in the extension's sources is a row here and every
  `extension` row is still used; every route row has a contract registry row
  (`server/test/contract/registry/`); the extension's capabilities equal the Capabilities table and
  are all in `SERVER_CAPABILITIES`; the API versions table, `API_LEVELS`,
  `EXTENSION_API_VERSION` and `VSCODE_API_VERSION` agree; every client route is in `client/src/app-routes.ts`; every
  frame message type appears on both sides.
- Behaviour: `@S-VSC-01` (a real VS Code with the packaged `.vsix` against the stand, including an
  older server without `vscode-embed-1`), `@S-AUTH-07` (Bearer, authorize), `@S-OTEL-02`
  (`/embed/live`), `@TOUR-03` (`embed.live`, `embed.sessions`, `vscode.authorize`), `@S-PLAT-01`
  (`capabilities` list and `vscodeApi`), contract row `F01-health-version`.
