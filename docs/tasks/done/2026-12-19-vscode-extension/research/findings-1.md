---
type: "Research"
title: "VS Code extension — planning research findings (pass 1)"
description: "Archive of the research subagent report used for impl-plan.md (2026-12-19)."
---

## Requirements summary
Build a VS Code extension, published to the VS Code Marketplace and Open VSX, that sits on top of the existing Log Hub install path. It does not add a new way to run Log Hub.
- **Identity (FR-0):** before anything else, ask for an email in the extension's own view. Prefill it from the VS Code account, else from `git config user.email`, and store it.
- **Detect and reuse (FR-1, FR-2):** probe `GET /api/v1/auth/config` (presence and mode), `GET /health/version` (running version) and Docker / Compose v2. Reuse a running instance.
- **Install (FR-3, FR-3a, FR-4):** with consent, run the release kit (`install.sh` / `install.ps1` from `releases/latest/download/`) into `$HOME/artisyn-log-hub` with `AUTH_MODE=none`, `LOGHUB_WORKERS=2` and a 1 GiB app memory limit. Without Docker, show only a short "Docker is required" message.
- **Kit change:** this task includes a backward-compatible change: `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}` in the compose file, and the installers copy `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` into `.env` on first install only.
- **Status / Update / Stop (FR-5, FR-6):** Update and Stop work only for an install in the kit's default folder. The extension checks GitHub `releases/latest` at most once per 24 h.
- **Update extras (FR-6a–c):** optional Safe update (`pg_dump -Fc` backup, deleted after a healthy start); remove the replaced app image by exact tag; offer a hook `upgrade` for connected folders whose hook is older than the server's.
- **Panel (FR-7):** a webview of the local UI plus "Open in browser".
- **Connect (FR-8, FR-9):** run `npx <url>/static/artisyn-hooks-installer.tgz install` per workspace folder, with a new `vscode-<folder>` API key on first connect, created via identify + `POST /api/v1/api-keys`. The extension stores no keys. Several folders and windows can be connected at once.
- **Live (FR-11):** an Activity Bar container with two views. The Live view is a webview of a new Live-only web-UI route reusing the Live modal's components. The extension host only polls `GET /api/v1/otel/live/status` every 10 s, with a cookie from `POST /auth/identify`, to drive a view badge and an animated status-bar item. "View Claude Sessions" opens the panel on a repository page or `/main`.

## Wireframes
These are in `docs/tasks/todo/2026-12-19-vscode-extension/wireframes/`. Some of them predate the final requirements.
- **activity-bar-live.svg** shows:
  - Live view: KPIs (sessions / agents, cost, cost per minute over 5 min, tokens, cache hit) and the Live tree Home → team / No team → repo → session → agent.
  - A "Selected session" box and the "View Claude Sessions" button.
  - Toolbar: Pause polling · Refresh · Open Live in panel.
  - Status bar text "Log Hub · Live 2 · 3 agents · $1.24".
  - Placeholders: "Nothing is live right now", "No local Log Hub found", "Live view needs AUTH_MODE=none / Open the Log Hub panel to sign in", "Log Hub offline since 19:31".
  - It still shows an "optional pulse" icon swap, which the requirements drop because the icon is static.
- **install-consent.svg** shows the consent dialog: folder `~/artisyn-log-hub`, URL `http://localhost:5003`, containers "log-hub (app), postgres", downloads, auth mode none, version, Cancel / Install, a progress notification and the FR-4 toast. Three things are stale against the requirements:
  - There is a "Change…" button on the install folder, but FR-3 forbids a custom folder.
  - "Resources: idle RAM ≈ ? (open question)" should now show `LOGHUB_WORKERS=2` and the 1 GiB limit read-only (FR-3a).
  - It has no "Safe update" dialog at all.
- **panel-webview.svg** shows the full UI in a panel with Open in browser and Refresh, an "update available" notification (Update / Release notes / Later), and a "not running" variant with Retry / Show log.
- **sidebar-view.svg** shows:
  - A LOCAL SERVER section: Running, URL, version, AUTH_MODE, install folder, Docker version, update banner, buttons.
  - A PROJECTS section: connected, older hook (amber, Upgrade), not connected (Connect), "points to another server" (Switch…), plus "Other windows connected to this server".
  - "Other windows connected" is not a requirement anywhere, and nothing provides that data. The plan should drop it or define it.

## Knowledgebase
- `docs/knowledgebase/release-pipeline.md`:
  - The kit is built by `scripts/release-kit.js` from `release-template/`.
  - The installers already run non-interactively with `VERSION`, `INSTALL_DIR` and `FORCE` env vars.
  - They refuse a downgrade, keep `docker-compose.yml.prev` (the previous image tag lives there, which is what FR-6b needs), generate `.env` on first install only, and run the Mode 1 `local-check` / `AUTH_NONE_TRUSTED_PEERS` fix.
  - There is no VS Code publishing in CI today. FR-10 needs a new job plus Marketplace / Open VSX tokens, which the owner has to set up.
- `docs/knowledgebase/technical-design-principles.md`: upgrade forward, never downgrade, only touch what Log Hub owns, fail open, keep files readable by older versions. These apply to the kit change and the hook `upgrade` offer.
- `docs/knowledgebase/twins-and-cross-cutting-rules.md`:
  - A new env var gets a commented line in `release-template/.env.example`.
  - Never add a compose `environment:` entry without a default.
  - A new lazy page joins an existing lazy-group barrel. The client is at 10 `import()` targets, which is the hard maximum, so the Live-only route must reuse the repository-tabs chunk where `LiveModal` lives.
  - A twin needs every copy changed in one task, so a client copy of `normalizeRepoUrl` would become a registered twin.
- `docs/knowledgebase/client-routing-and-layout.md`:
  - The app uses a hash router (`createHashRouter`), so URLs are `http://localhost:5003/#/repos/<id>`, not `/repos/<id>`.
  - Every route path comes from `client/src/app-routes.ts` (`ROUTE`, `ROUTE_ACCESS`).
  - The `?live=<nodeKey>` param, `useLiveUrlState`, and the consent gate in `AppLayout` (it will also gate a Live-only route inside the authed layout).
- `docs/knowledgebase/algorithms/worker-count.md`: byMemory = floor(1024 / 512) = 2 for a 1 GiB limit, so 2 workers fit. `LOGHUB_WORKERS=2` overrides anyway. `availableMemoryMiB()` reads the cgroup limit via `process.constrainedMemory()`.
- `docs/knowledgebase/algorithms/otel-live-tree.md` and `docs/knowledgebase/otel-tabs.md`: Live tree and node-key grammar. The client never builds keys.
- `docs/knowledgebase/authorization-and-authentificaiton.md`: Mode 1 local-caller gate, `AutoIdentifyGuard`, session cookie naming.
- `docs/knowledgebase/hook-installation.md`:
  - `npx` caches the installer by name + version.
  - Non-interactive defaults: `--otel-traces` → yes, `--otel-existing` → keep.
  - Config keys live in `log-hub.json` / `log-hub.local.json`.
- `docs/knowledgebase/repo-identity.md`: `repositories.repo_url` is the normalised remote (`normalizeRepoUrl`, SSH → https, `.git` stripped), or `<email>/<path>` for a repo without a remote. Mapping a workspace folder to a repoId depends on this.
- `docs/knowledgebase/test/index.md` and `docs/knowledgebase/test/scenarios.md`: scenario stand, tours, contract registry. `tests/scenarios/view/s-otel-02.spec.ts` (`@S-OTEL-02`, mode A) covers the Live modal, so a step for the Live-only route goes there. `tests/scenarios/tours/tour-10-registry.spec.ts` fails on any new `ROUTE` without a row in `screen-registry.ts`.
- `docs/knowledgebase/user-docs-and-site.md`: shipped user docs live in `user-docs/` + `nav.json`. A page for the extension goes here (offline-first rule).
- `docs/knowledgebase/server-endpoint-map.md` and `docs/knowledgebase/static-asset-serving.md`: route conventions and the security headers (see gaps).

## Existing patterns
**Kit and versions**
- `release-template/docker-compose.yml`:
  - Fixed container names `artisyn-log-hub` / `artisyn-log-hub-db`; app published only on `127.0.0.1:5003:3000`.
  - `env_file: .env`, so `LOGHUB_WORKERS` in `.env` reaches the app with no compose edit.
  - `db` service with `POSTGRES_USER` defaulting to `postgres` and `POSTGRES_DB` to `a-log` (the parameters `pg_dump` needs).
  - `mem_limit` is not set today.
- `release-template/install.sh` (`main`, `image_tag`, `env_value`): step 6 builds `.env` from `.env.example` via sed on first install only, which is where to append `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT`. `.env.example` has only a commented `#LOGHUB_WORKERS=`. The `install.ps1` mirror is `Install-ArtisynLogHub`; step 6 is around line 241.
- `scripts/release-kit.js` (`kitFiles`) with `scripts/__tests__/release-assets.algo.test.js` and `docs/algorithm-examples/release-assets.json`: copies `install.sh` / `install.ps1` unchanged, so it needs no change for the kit edit.
- `server/src/health/health.controller.ts` `getVersion`: public `GET /health/version` → `{version, gitCommit, origin?}`. Dev builds answer `version: 'dev'`; local builds `local` / `local-<stamp>`.
- `server/src/log-hub-release/log-hub-release.constants.ts`: the server already uses `https://api.github.com/repos/DataArt/artisyn-log-hub/releases/latest` for its admin new-release badge. Reuse the same URL for the latest-release check.

**Auth and API keys**
- `server/src/auth/auth.controller.ts`:
  - `config` (`GET /api/v1/auth/config` → `{mode,…}`).
  - `identify` (`POST /api/v1/auth/identify` `{email}`): Mode 1 only, localhost only (403 `not_local` otherwise), find-or-create the user, `req.logIn` sets the cookie.
  - `local-check`.
- No CSRF / Origin check exists server-side, so extension-host `fetch` calls work.
- `server/src/auth/guards/auto-identify.guard.ts` + `AuthService.autoIdentifyMode1`: an unauthenticated local request without a cookie is silently logged in as the only user or user #1, not as the FR-0 email.
- `server/src/api-keys/api-keys.controller.ts`: `POST /api/v1/api-keys` `{name, expires_at?}` behind `SessionAuthGuard` (cookie) → key.

**OTEL Live**
- `server/src/logs/otel/otel-live.controller.ts`: `GET /api/v1/otel/live/status` → `{live, liveSessions, liveAgents, costUsdMicros (decimal string), spark?}` and `GET /api/v1/otel/live?node=&panel=&tz=&split=`. Both are user-wide behind `SessionAuthGuard`.
- `client/src/models/otel-live.ts`: DTOs. Status fields beyond `live` / `liveSessions` are optional.
- Client Live code:
  - `client/src/viewer/live/` (`LiveModal.tsx`, `LiveTree.tsx`, `LiveViewPane.tsx`, `LiveDetailsPanel.tsx`, `useLiveUrlState.ts`, `live-links.ts`).
  - `live.constants.ts` (`LIVE_STATUS_POLL_MS = 10_000`); `OTEL_SESSION_POLL_MS = 5 s` via `useOtelLivePoll`.
  - `client/src/viewer/components/top-nav/LiveNavItem.tsx` mounts the modal.
- A Live-only route should wrap `LiveModal`'s inner layout without the Dialog and reuse `useLiveUrlState`.

**Client routing and build**
- `client/src/app-routes.ts` plus `main.tsx` (`createHashRouter`, `Bootstrap` → `AuthGuard` → `AppLayout` consent gate → `AppShell`).
- A Live-only route must decide whether it renders without `AppShell` and top nav, and must get a `ROUTE_ACCESS` entry and a `screen-registry.ts` row.
- `client/src/viewer/pages/api-keys/InstallTab.tsx`: builds `npx "<origin>/static/artisyn-hooks-installer.tgz?v=<version>" install --server-url … --api-key …`, with the version from `GET /static/installer-version.json` → `{version}`. That file is written by `scripts/build-hooks-installer.js` and is the server's hook version for the FR-6c comparison.
- `server/src/installer/installer.controller.ts`: serves the tarball and ignores `?v=`.

**Installer CLI**
- `artisyn-hooks-installer/src/index.ts`:
  - Flags `--server-url`, `--api-key`, `--otel-traces=yes|no`, `--otel-existing=proxy|keep|replace`, `--allow-downgrade`.
  - `upgrade` takes no URL or key.
  - There is no `--yes` / non-interactive flag.
- `artisyn-hooks-installer/src/install.ts` `runInstall`:
  - Requires `.git` directly in the cwd ("Run this command from the root of a git repository").
  - If `.claude/` is missing it asks `[Y/n]` over stdin via readline. An empty line creates the directory; with stdin closed at EOF the prompt may never resolve. The extension should write `"\n"` to stdin or pre-create `.claude/`.
  - The connection check and "proceed?" prompt run only with a TTY.
- `mergeConfigLocal`: existing `log-hub.local.json` keys are kept and only CLI overrides are applied. So re-running Connect without `--api-key` keeps the folder's key (FR-8).
- `readPluginVersion` reads `.artisyn/marketplace/plugins/log-hub-hooks/.claude-plugin/plugin.json` `version`, which is the installed hook version for FR-6c.
- `hook/.claude/telemetry_tool/env-context.js`: `log-hub.json` + `log-hub.local.json` are shallow-merged and the local file wins for `serverUrl` / `apiKey`. This is the "connected" rule. Trailing slashes are stripped by the installer.

**Tests**
- Scenario `tests/scenarios/installer/s-inst-01.spec.ts`: runs the stand's installer tgz with stdin as a pipe, never a TTY.
- `tests/scenarios/view/s-otel-02.spec.ts`: the Live modal.
- `tests/scenarios/auth/s-auth-07.spec.ts`: mode matrix covering identify and local-check.
- Contract rows for the OTEL routes: `server/test/contract/registry/f25-otel.ts`.

**Packaging precedent and conventions**
- `work-hub/` and `agentbook/` are top-level products outside `npm run build`, with their own health checks (`work-hub-health-checks.json`).
- PoC convention: `docs/pocs/<datetime>-<slug>/` (`poc` skill).

## Open gaps
1. **Framing is blocked, so FR-7 and FR-11 cannot work without a server change.**
   - `server/src/common/security-headers.ts` sets CSP `frame-ancestors 'none'` and `frameguard: deny`.
   - `server/src/main.ts:132-133` sets `X-Frame-Options: DENY` and `frame-ancestors 'none'` on every response.
   - A VS Code webview shows localhost in an iframe, so the requirements' "no server change" is incomplete.
   - The plan must pick a narrow, backward-compatible relaxation and weigh clickjacking, given that Mode 1 has no CSRF protection. Options: allow `vscode-webview:` only, possibly only for `AUTH_MODE=none` or only for specific routes.
   - Older servers stay unframeable, which needs a fallback such as "Update Log Hub" or opening in the browser.
2. **Cookies in the iframe are untested.** The session cookie is `SameSite=Lax`, and inside a `vscode-webview://` top-level the localhost frame is likely third-party.
   - Without a cookie, every frame request falls to `AutoIdentifyGuard`, which picks the only user or user #1, not the FR-0 email.
   - The FR-11 identity criterion needs a PoC first. Options: the SPA calls identify inside the frame; `SameSite=None; Secure` on localhost; an email hint passed in the URL.
3. **Detecting the Live-only route on older servers.** The hash router's catch-all `*` redirects to `/main`, so a missing route returns no 404.
   - Detection must be by `/health/version` (comparison breaks on `dev` / `local*` versions) or by a new marker, for example a field in `/api/v1/auth/config` or a static file.
   - The plan must also define the route's chrome: whether it renders without `AppShell` / top nav, and what the consent screen does in a webview.
4. **Links from the frame to the extension.** "Open session ↗" and other in-frame links currently navigate inside the SPA. Opening them in the FR-7 panel needs a `postMessage` bridge from the frame to the webview to the extension, and the SPA needs an embed mode. No pattern exists.
5. **Mapping a workspace folder to a repoId** for "View Claude Sessions" with nothing selected.
   - `normalizeRepoUrl` is server-only, and local repos use `<email>/<path>`.
   - Options: a client-side twin of the normaliser (registered twin plus algorithm rows), or a new lookup route / query on `GET /api/v1/repositories` (needs a contract row).
6. **Where the extension lives, how it builds and how it is tested.**
   - No existing VS Code / IDE integration code exists; JetBrains is not referenced anywhere.
   - No `vsce` / `ovsx` packaging and no publishing job in `release.yml`.
   - Test policy allows only algorithm / contract / scenario tests, and nothing exists for testing a VS Code extension.
   - Options: pure decision modules with an algorithm doc and rows (connected rule, version compare, update eligibility), plus scenario steps for the server, client and kit parts. Health checks for the new package (lint / typecheck) must be added to `repo-health-checks.json`, or the package treated like `work-hub/`.
7. **`mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}`.** I believe Compose v2 reads `0` as "no limit", but this is unverified and needs a quick check on supported Compose versions. The value format the extension passes (`1g` vs bytes) is also undecided.
   - No scenario runs `install.sh` / `install.ps1` today; only `/big-prod-e2e-test` (manual) exercises the kit. The kit change has no automated test home.
8. **Installer has no folder-root or `.claude/` handling for this use.** It needs `.git` in the folder root itself, so a subfolder of a repo fails. The `.claude/` prompt reads stdin and has no explicit non-interactive flag. The plan must choose: pre-create `.claude/` or feed `"\n"`, and map the folder to its git root (`ARTISYN_PROJECT_ROOT` exists hook-side).
9. **Things no code covers:**
   - The cross-window install/update lock in global storage.
   - The 24 h shared release-check cache.
   - Free-space check, `pg_dump` and backup cleanup.
   - Image removal by tag, taken from the `image:` line of `docker-compose.yml.prev`, which is the reliable source of the old tag.
   - "Other windows connected" in the sidebar wireframe has no data source.
10. **A non-`none` instance:** Connect asks for an API key, but the Live badge cannot identify, which matches the wireframe's "Live view needs AUTH_MODE=none" placeholder. The plan should state this explicitly.
11. **User docs:** shipped docs need a new `user-docs/` page (offline-first) and a `nav.json` entry. The tour registry covers help slugs, so it needs a row too.
12. **Remote VS Code (SSH / WSL / containers):** the requirements say local-only. Any port forwarding through the webview (`asExternalUri`) is undefined and should be explicitly scoped out.
