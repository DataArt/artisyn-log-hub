---
type: "PoC"
title: "VS Code webview: cookies in a cross-site frame, and Compose mem_limit 0"
description: "Checks whether Log Hub's SameSite=Lax session cookie works when the UI is framed by a webview, and how Compose treats mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}."
---

# PoC — webview frame cookies and Compose `mem_limit: 0`

Task: [VS Code Extension for Log Hub](../../tasks/todo/2026-12-19-vscode-extension/requirements.md)

## Questions

1. A VS Code webview shows `http://localhost:5003` in an iframe whose top document is
   `vscode-webview://<uuid>` (another site). Does Log Hub's `SameSite=Lax` session cookie get set
   and sent back there? Would `SameSite=None; Secure` work on plain-http localhost? Does a custom
   request header set by the framed page's own `fetch` reach the server?
2. Does `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}` mean "no limit" when the variable is unset, and
   which value formats work?
3. If a response sends both `X-Frame-Options: DENY` and a CSP `frame-ancestors` that allows the
   parent, does the frame render?

## How to run

From this folder:

- `node poc.mjs` — uses the repo root's Playwright Chromium. The top page is on `127.0.0.1`, the
  framed page on `localhost`, so the frame is cross-site (the same position as a webview).
- `cd compose` then, for each value `V` in empty, `1g` and `1073741824`:
  `LOGHUB_APP_MEM_LIMIT=V docker compose -p lhpocmem up -d`, then
  `docker inspect lhpocmem-app-1 --format '{{.HostConfig.Memory}}'`, then
  `docker compose -p lhpocmem down`. The image is any local image; `sleep` is the entrypoint.
- `node xfo.mjs` — two frames: one gets XFO DENY with a `frame-ancestors` that allows the parent,
  the other gets XFO DENY with `frame-ancestors 'none'`.

## Result

1. Chromium 148.0.7778.96:
   - `SameSite=Lax`: the cookie is **not** stored, and the next request carries no cookie.
   - `SameSite=None; Secure`: it **is** stored and sent, because localhost counts as a secure
     context.
   - The custom header `X-Hint` reached the server in both cases.

   ```
   {"mode":"lax","cookie":"","hint":"a@b.c"}
   {"mode":"none","cookie":"sid_none=1","hint":"a@b.c"}
   ```

   **Conclusion:** the framed UI cannot keep a session with today's cookie. `AutoIdentifyGuard`
   guards only `/auth/me`, so that route would answer as the only user or user #1, and every data
   route would answer 401.
   Two ways out:
   - Switch the cookie to `SameSite=None`. This widens CSRF exposure for every browser tab.
   - Have the framed SPA send an identity hint header that the Mode 1 guard honours. This needs
     no cookie.
2. Docker 29.10.1 with Compose v5.8.1:

   | `LOGHUB_APP_MEM_LIMIT` | `HostConfig.Memory` |
   |---|---|
   | unset | 0 (no limit) |
   | `1g` | 1073741824 |
   | `1073741824` | 1073741824 |

   So unset means no limit, and `1g` is a valid value to pass.
3. `node xfo.mjs`: the response sends `X-Frame-Options: DENY` together with
   `frame-ancestors 'self' <parent origin>`.
   - Chromium renders the frame (`allow: "inner"`), because CSP `frame-ancestors` overrides XFO.
   - With `frame-ancestors 'none'` the frame stays blocked (`none: ""`).

   So Log Hub can keep `X-Frame-Options: DENY` for old browsers and add only the webview schemes
   to `frame-ancestors`.
