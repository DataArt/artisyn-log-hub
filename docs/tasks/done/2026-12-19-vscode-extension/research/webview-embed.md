---
type: "Research"
title: "Showing Log Hub inside a VS Code webview: framing, identity, memory limit"
description: "Planning-time findings that shape the server/client changes of the VS Code extension (2026-12-19)."
---

# Showing Log Hub inside a VS Code webview

The PoC and how to run it: `docs/pocs/2026-12-19-2034-webview-frame-cookies/`.

## Framing is blocked today

There are two places that forbid framing on every response:

- `server/src/common/security-headers.ts` sets helmet `frame-ancestors 'none'` and frameguard DENY.
- The `main.ts` middleware sets `X-Frame-Options: DENY` and `frame-ancestors 'none'`.

So without a server change, both the FR-7 panel and the FR-11 Live view render blank.

The fix is to add only the desktop VS Code schemes (`vscode-webview:` and `vscode-file:`) to
`frame-ancestors`. `X-Frame-Options: DENY` can stay. The PoC confirmed that Chromium lets CSP
`frame-ancestors` override XFO: a frame with XFO DENY and an allowing `frame-ancestors` rendered;
one with `'none'` did not. A web page can never have those schemes, so this does not open the app
to clickjacking from websites.

## Session cookie does not work inside the frame

The webview's top document is `vscode-webview://…`, a different site from localhost. In Chromium
148, a `SameSite=Lax` cookie set by the framed localhost page was not stored, and was not sent
back. Today's session cookie is Lax, so the framed SPA cannot keep a session.

`AutoIdentifyGuard` guards only `GET /auth/me`, and there is no global guard. So in the frame,
`/auth/me` would auto-identify as the only user or user #1, and every data route, which uses
`SessionAuthGuard`, would answer 401. Any fix has to act before every guard, as a global
middleware.

`SameSite=None; Secure` would work, because localhost counts as a secure context. It is rejected:
it would send the cookie on cross-site requests from every browser tab, which widens CSRF in a
mode that has no CSRF check.

A custom request header from the framed page's own `fetch` does reach the server. A website
cannot send such a header to localhost: a cross-origin custom header needs a CORS preflight, and
the server answers none. So a Mode 1 identity hint header carries no more power than the existing
localhost-only identify.

The client has no EventSource or WebSocket, and all its calls go through `fetch`. A single
boot-time `fetch` wrapper in embed mode therefore covers every request.

## `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}`

Tested with Docker 29.10.1 and Compose v5.8.1:

| `LOGHUB_APP_MEM_LIMIT` | Resulting memory limit |
|---|---|
| unset | 0 (no limit) |
| `1g` | 1073741824 bytes |

The extension passes `1g`.

## Workspace folder → repoId

The client has no copy of `normalizeRepoUrl`, and adding one would create a registered twin. A
folder with no remote has the identity `<email>/<path>` (`toLocalRepoIdentity`).

The chosen approach is a server lookup route. It takes the raw value the hook would send (the git
remote, or the repo root path when there is no remote) and applies the ingest identity rule
unchanged.
