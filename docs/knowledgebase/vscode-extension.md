---
type: "Architecture Guide"
title: "VS Code Extension"
description: "The Log Hub VS Code extension in vscode-extension/: its modules, the pure decisions module, detection and the managed check, install / update / stop through the release kit and the cross-window kit lock, Connect, Try update of a Log Hub it did not install, the native Live tree and the panel frame, the embed contract with the web UI (hash parameters, X-LogHub-Identify-As, frame messages, vscode-embed-1), its checks and tests."
tags:
  - vscode-extension
  - client
  - auth
  - release
generated: { by: "claude-code", at: "2026-12-22T16:30:00+04:00" }
---

# VS Code Extension

`vscode-extension/` is a separate package: the **Artisyn Log Hub** extension (Marketplace id
`tsyplakov-labs.artisyn-log-hub`). It runs a local Log Hub through the release kit, connects workspace
folders with the hook installer and frames the web UI in VS Code. It is not part of the root
`npm run build` or `dist/`; it ships as its own `.vsix` (publishing:
[release-pipeline.md § VS Code extension publishing](release-pipeline.md#vs-code-extension-publishing)).
User-facing text: `user-docs/vscode-extension.md`. Task: `2026-12-19-vscode-extension`.

## Package and build

- `npm run build` (in `vscode-extension/`) = `scripts/build.mjs`: esbuild bundles into the
  gitignored `out/` — `out/extension.js` (extension host, CJS, `vscode` external),
  `out/webview/frame-host.js` (the browser IIFE of the panel's webview page). `--production`
  minifies and drops source maps.
- `npm run package` builds with `--production` and runs `@vscode/vsce package --no-dependencies`
  (no runtime dependencies: Node built-ins and `vscode` only).
- Checks (in `repo-health-checks.json`, static group, and `checks.yml`): `npm run typecheck`
  (tsc) and `npm run test` (`node --test` over `src/__tests__/*.algo.test.ts`, run directly with
  Node's type stripping — so the sources use erasable syntax only and `.ts` relative imports, as
  `packages/` does).
- Listing icon `media/icon.png` (256×256 PNG, rendered from the source `media/icon.svg`, which
  `.vscodeignore` keeps out of the `.vsix`; the Marketplace takes no SVG icon) and `galleryBanner`
  `#2238a3` dark. The activity-bar icon stays the monochrome `media/log-hub.svg`.
- Manifest (`package.json` `contributes`): View Container `logHub` with three views — the native
  trees `logHub.live` (Live) and `logHub.server` (Servers, with `viewsWelcome` asking for the
  email while the context key `logHub.hasEmail` is false) and the webview `logHub.sessions`
  (Sessions) —, setting `logHub.url` (default `http://localhost:5003`: the Log Hub of a window
  that has no other — see [Log Hubs of a window](#log-hubs-of-a-window-serversts); a fresh install
  always uses 5003) and the `logHub.*` commands. Activation:
  `onStartupFinished`.

## Modules (`vscode-extension/src/`)

| Module | Role |
|---|---|
| `extension.ts` | `activate`: wires the modules, registers the commands, routes frame messages (`open` → panel, `selection` → remembered repo id) and Live tree clicks (`logHub.live.openNode` → panel) |
| `decisions.ts` | Every decision as a pure function, no `vscode` import: `classifyProbe`, `isManaged`, `serverActions`, `tryUpdatePlan` / `retagImage`, `updateAvailability` / `compareStrictSemver`, `isReleaseCacheFresh`, `freeSpaceVerdict`, `folderConnection`, `windowLiveTree`, `viewSessionsTarget`, `emailPrefill`, `activeServer` / `knownServers` / `serverOrigin`. Algorithm doc: [vscode-extension-decisions](algorithms/vscode-extension-decisions.md), rows `docs/algorithm-examples/vscode-extension-decisions.json` |
| `state.ts` | `globalState`: `logHub.email`, `logHub.latestRelease` `{tag, checkedAt}`. No key or token there |
| `remote-auth.ts` | `RemoteAuth` (FR-12): browser sign-in to a Log Hub on another machine — PKCE, loopback listener on `127.0.0.1:<random>`, paste fallback, token exchange; the credential `{token, keyId, keyName, email}` lives in `context.secrets` (`logHub.remote.<origin>`, the OS keychain) and in memory only; `signOut` revokes it on the server. Below: [Remote sign-in](#remote-sign-in-fr-12) |
| `servers.ts` | `ServerList`: the known Log Hubs (`globalState` `logHub.servers`) and this window's active one (below); `configuredUrl()` in `detect.ts` returns it |
| `identity.ts` | FR-0 prefill: stored email, else a silent `getSession('microsoft')` label when it is an email (a GitHub label is a login, never used), else `git config user.email` |
| `detect.ts` | `Detector`: probe + Docker + managed check + the FR-5a Try update plan (below); runs on activation, window focus and user actions — no timer |
| `release.ts` | `ReleaseChecker`: GitHub `releases/latest` (same URL as the client's `log-hub-release.constants.ts`), cached 24 h in `globalState`; a failure keeps "latest version unknown" |
| `kit.ts` | `Kit`: install, update (Safe update backup, free-space check), Try update (FR-5a), stop, image cleanup |
| `lock.ts` | `KitLock`: the cross-window kit lock (below) |
| `projects.ts` | Names of the folders connected to a server (for the Update / Stop confirmations) |
| `git.ts` | Folder → git root and raw repo value (registered twin of the hook's `git-context.js`, see [twins](twins-and-cross-cutting-rules.md)) |
| `connect.ts` | `Connector`: per-folder state, Connect, Upgrade hook, the FR-6c upgrade offer |
| `session.ts` | `LogHubSession`: with a token for the URL's origin every call sends `Authorization: Bearer` (a 401 forgets the token); otherwise `POST /api/v1/auth/identify` with the FR-0 email, cookie kept in memory, one re-identify on a 401 |
| `live.ts` | `LiveMonitor`: badge and status bar from `GET /api/v1/otel/live/status` |
| `embed.ts` | Embed URLs (`as=<email>`, or `auth=bearer` with a token), `embedTarget` (no-email / not-found / sign-in / too-old / ready, `bearer` when signed in with a token), frame message parsing |
| `view-sessions.ts` | Path for "View Claude Sessions", `windowRepos` / `windowRepoIds` (the window's connected folders → repository ids and folder names through the lookup route, cached per session) and `sessionPath` (`/repos/<id>?session=<sid>&panes=0`) |
| `messages.ts` | Shared user strings and formatters |
| `exec.ts` | Child processes (`run`, `runStreaming`) |
| `views/servers-tree.ts` | **Servers** native tree: the active Log Hub ("Local server" or "Log Hub at <host>") with its steps (your email, the Log Hub, one "Project <folder>" row per workspace folder), each with a state icon and at most one action row under it ("Install Log Hub…", "Update to X…", "Connect <folder>", "Upgrade hook to X", "Open Log Hub"); rare actions in the row's context menu (`contextValue` flags `canBrowser canPanel canUpdate canTryUpdate canStop canReconnect`); then one collapsed row per other known Log Hub (click: switch this window to it) and "Connect to another Log Hub…". The email is set in an input box (`logHub.setEmail`) |
| `views/sessions-view.ts` | **Sessions** `WebviewView`: frames the web session list `#/embed/sessions?repo=<id>…&name=<folder>…` of the window's repositories (below) |
| `views/live-tree.ts` | The **Live** view: a native `TreeView` of the window's repositories (below) |
| `views/frame-view.ts`, `views/panel.ts` + `webview/frame-host.ts` | The **panel** `WebviewPanel` that frames the web UI (`#/<path>`, default `/main`; a Live node `#/embed/live?live=<key>&tree=0`). Message types: `webview/frame-protocol.ts` |

## Detection and the managed check

`detect.ts`, decided by `classifyProbe` / `isManaged` / `serverActions`:

1. `GET <url>/api/v1/auth/config` — non-JSON, or JSON without `mode`, means **port in use by
   something else** (`foreign`); no answer means **not found**.
2. `GET <url>/health/version` — version and `capabilities` (`vscode-embed-1` → embed support; an
   older server lacks the field).
3. `docker version` / `docker compose version`.

An install is **managed** when `<home>/artisyn-log-hub/docker-compose.yml` exists **and** the
running `artisyn-log-hub` container's `com.docker.compose.project.working_dir` label equals that
folder (case-insensitive on Windows). Only a managed install gets Update and Stop; otherwise the
view says "Not installed by this extension." and Stop stays disabled.

**Try update (FR-5a).** For a found Mode 1 Log Hub that is not managed (and Docker with Compose is
there), `detect.ts` finds the container that publishes the URL's port (`docker ps --filter
publish=<port>`, local hosts only), reads its image and Compose labels (`project`, `working_dir`,
`config_files`, `service`), reads the config files and the project's services, and asks
`tryUpdatePlan`. With a plan the Servers tree's "Installed outside VS Code" row says "Try update
works" and a "Try update to X…" row appears when a newer release exists (the update notification
and `Update local Log Hub` lead there too); without one the row's tooltip ends with the reason (`tryUpdateUnavailable` in `kit.ts`). `Kit.tryUpdate()` runs under
the kit lock: the FR-6a confirmation (Safe update only with a `db` service; backup / free space
through `docker compose -p <project> -f <file>… exec db`), `retagImage` on the one image line (the
old file kept as `<file>.vscode-prev`), `docker compose … pull <service>` and `up -d <service>` in
the working folder, healthy = the new version answers; on failure the old file goes back and the
service is started on it again. The replaced image is removed only when unused.
Install is offered only when nothing answers and Docker with Compose v2 is present. A Log Hub in
any mode other than `none` gets only Open in browser (`SIGN_IN_NOTE`).

## Install, update, stop (`kit.ts`)

- **Install** (consent dialog first): downloads `install.sh` / `install.ps1` from
  `releases/latest/download/` into global storage and runs it non-interactively
  (`powershell.exe` on Windows) with `INSTALL_DIR=<home>/artisyn-log-hub`, `VERSION=<tag>`,
  `AUTH_MODE=none` and, for a fresh install, `LOGHUB_WORKERS=2` / `LOGHUB_APP_MEM_LIMIT=1g`
  (`FRESH_INSTALL_ENV`; the kit writes them into a new `.env` only — see
  [release-pipeline](release-pipeline.md)). Success = exit 0 and `/health/version` answers.
- **Update**: the confirmation names every connected project and warns that migrations are
  one-way. **Safe update** reads `POSTGRES_USER` / `POSTGRES_DB` from the install's `.env`
  (defaults `postgres` / `a-log`), sizes the DB with `pg_database_size` via
  `docker compose exec -T db psql`, estimates the new image as the current app image's size,
  refuses when the sum exceeds free space (`freeSpaceVerdict`), then writes
  `docker compose exec -T db pg_dump -Fc` to `<install>/backups/<old>-<ts>.dump`. The dump is deleted
  after the new version answers, kept (path shown) on failure. Success = the new version answers
  `/health/version`.
- **Image cleanup (FR-6b)**: the `image:` of `docker-compose.yml.prev` is removed with
  `docker image rm` only when it differs from the new image and no container uses it; failures are
  only logged.
- **Stop**: confirmation, then `docker compose stop` in the install folder.
- Output streams to the "Log Hub" Output channel; a failure shows one notification with the last
  error line (`LastErrorLine`: the kit's own `install.sh:` / `install.ps1:` line first) and
  "Show log". The install folder is never deleted.

### The kit lock (`lock.ts`)

Install, update and stop share one lock: `<globalStorageUri>/kit.lock` holding `{pid, startedAt}`.
Every VS Code window shares the global storage folder, so this serializes kit runs across windows.

- Created exclusively (`wx`); a lock older than 60 min, unparsable, or whose pid is gone
  (`process.kill(pid, 0)`; `EPERM` counts as alive) is stale and replaced.
- Other windows see `{held, mine: false}`, show "An install/update is already running in another
  window." with the kit buttons disabled, and poll the file every 5 s; when it is released they
  re-detect.

## Connect and projects (`connect.ts`)

Per folder, `folderConnection` decides **connected / older hook / other server / not connected**
from the folder's `.artisyn/config/log-hub(.local).json` server URL and the installed hook version
(`.artisyn/marketplace/plugins/log-hub-hooks/.claude-plugin/plugin.json`) against the server's
`GET /static/installer-version.json`.

Connect (Mode 1 only): `npx --version` (else "Node.js is required") → `git rev-parse
--show-toplevel` (else "needs a git repository") → confirm a switch from another server → on a
first connect or a switch, identify + `POST /api/v1/api-keys {name: "vscode-<folder>"}` (a taken
name gets `-2`, `-3`…) → `npx "<url>/static/artisyn-hooks-installer.tgz?v=<ver>" install
--server-url <url> [--api-key <key>] --otel-traces=yes --otel-existing=keep` in the git root, stdin
`"y\n"` then closed. A re-connect passes no `--api-key`, so the installer keeps the folder's key.
Upgrade hook runs the same tarball's `upgrade`. On Windows `npx` runs through `cmd.exe`.

Consent gate: before the key or installer step `noticeAccepted(url)` reads `GET
/api/v1/user-settings` for a `dataCollectionNotice` row with a `noticeHash` (the web UI's
acceptance; the server does not gate uploads on it). Without one Connect opens the panel (or the
browser without `vscode-embed-1`), where the web UI shows the notice, offers **Connect now** in a
notification and returns. Any failure of the check counts as accepted, so an older server never
blocks Connect.

## Live tree, the panel frame and the embed contract

### Live tree (`views/live-tree.ts`)

- A native `TreeView` (`logHub.live`), not a webview (owner, 2026-12-22). It polls
  `GET /api/v1/otel/live?tz=…` as the FR-0 user every 10 s, only while the view is visible, the
  window focused and a Mode 1 Log Hub with `vscode-embed-1` detected.
- Rows: `windowLiveTree` keeps only the repositories of the window's connected folders
  (`windowRepos`) and their sessions and agents; repositories are the roots. Each row: a short
  label (a repository by the name of its window folder, as in Sessions; a session by `shortLabel`:
  its prompt without the user's own email), the cost
  as description, a green icon while live, the full label and figures as tooltip.
- A click runs `logHub.live.openNode` → the panel on `#/embed/live?live=<key>&tree=0`: the node's
  view, KPIs, charts and details without the web UI's tree. Selecting a row remembers its
  repository for View Claude Sessions.
- Notices are the tree's message line (`frameNotice`, shared with Sessions), in this order: "Set
  your email in Servers to see Live here." (no FR-0 email), "No local Log Hub found…", the sign-in notice, "Update Log Hub to see
  Live here" — or "Live here needs a later Log Hub release (X is the latest)." when
  `tooOldAdvice` (`views/frame-view.ts`) says no release is newer —, "No project in this window
  is connected…", "Connected. Sessions show up here once Claude Code runs in this folder." (a
  connected folder whose repository has no session yet, so the lookup finds no id), "Nothing is
  live in this window's repositories…", and "Offline since hh:mm — showing the last data" over the
  last rows.
- Title buttons: Open Log Hub in browser (the server-wide view), Refresh, Pause / resume the
  badge, Collapse all.

### Sessions view (`views/sessions-view.ts`)

- A `WebviewView` (`retainContextWhenHidden`) with the same `FrameController` as the panel (kind
  `sessions`). It frames `#/embed/sessions?repo=<id>&name=<folder>` (one pair per connected
  folder of the window, from `windowRepos`) — the client's `EmbedSessionsPage` under
  `EmbedLayout`: the web `SessionListPanel` itself, with its view-mode select (by branch, date,
  user, plain, by tag), tag and attribute filters and "show all users"; prefs are the web list's
  (`useSessionListPrefs`). More than one repository → a repository select above it. It polls
  every 30 s.
- A click posts `{type:'open', path:'/repos/<id>?session=<sid>&panes=0'}` (`embedSessionPath`, twin
  of `sessionPath`); the extension opens it in the panel, where `embedPanesHidden` drops the app's
  top nav, left nav, repository header and tab bar and the session list column — only the session,
  and the client's `useEmbedPanesLock` turns any navigation away from it back (a dead end on
  purpose; more is one click away in the browser). Live's "Open session ↗" / "Open OTEL tab ↗"
  open with `panes=0` too. Picking a repository posts `selection` (View Claude
  Sessions uses it).
- Before the frame: "Loading sessions…"; no connected folder / no repository known to the server
  yet → `NO_CONNECTED_REPO` / `NO_SESSIONS_YET` with "Open Servers" (`FrameController.setBlocked`);
  server notices (not found, sign-in, too old) as in the panel. Title button: Refresh sessions.

### Log Hubs of a window (`servers.ts`)

- Known Log Hubs: the local one (`http://localhost:5003`), then the added ones (`globalState`
  `logHub.servers`, origins, shared by all windows), then the active one when it is not listed.
- Every window has its own **active** Log Hub (`activeServer` in `decisions.ts`): the one switched
  to by hand in this workspace (`workspaceState` `logHub.activeServer`), else the one the first open
  folder's hook uploads to (`serverUrl` of its config — opening a repository picks its own Log
  Hub), else the `logHub.url` setting. `setActiveServerUrl` feeds it to `configuredUrl()`, so
  detection, sessions, Live and the frames follow it; a change re-runs detection. Switching one
  window never moves another.
- "Connect to another Log Hub…" adds an address to the list and switches this window to it (a Log
  Hub on another machine signs in first). **Switch Log Hub…** (Servers "…" menu, command palette)
  is a quick pick of the known ones; a click on another server's row switches too. **Remove from
  list** (context menu of an added one) signs VS Code out of it and drops it; a window pinned to it
  falls back. To connect a repository to another Log Hub: switch to it, then "Connect to this Log
  Hub…" on the project row.
- Older versions kept the choice in `logHub.url` (global); it stays the default, nothing migrates.

### Servers tree (`views/servers-tree.ts`)

- No FR-0 email: the tree is empty and the view's welcome content says what Log Hub does with one
  button "Set your email". Then the active Log Hub ("Local server", or "Log Hub at <host>"; its
  tooltip says why this window uses it — switched by hand, the folder's hook, or the setting) (description: running / sign-in / port in use /
  not found, with the host) and its steps, each a state icon (done / to do / warning / busy):
  "Your email" (click to change), "Log Hub" ("Log Hub is running · version X" with "Open Log Hub",
  "Update to X…" or "Try update to X…" only when a newer release exists, "Installed outside VS
  Code" with the FR-5a reason; "Install Log Hub…" when nothing answers and Docker is there; Docker
  required; port in use; uses sign-in with "Open in browser"), and one "Project <folder>" row per
  workspace folder (connected / older hook with "Upgrade hook to X" / uploads to another server
  with "Connect to this Log Hub…" / not connected with "Connect <folder>" / not a git repository).
- Context menu of the server step: Open Log Hub panel, Open Log Hub in browser (also inline),
  Update… / Try update…, Stop… (only for a managed install), Status; of a connected project:
  Reconnect. Title: Open Log Hub panel, Open in browser, Check again; "…": Status, Set email,
  Connect to another Log Hub….
- Every row's `accessibilityInformation` is label, state and tooltip, so screen readers (and
  S-VSC-01) read the details.
- Below the active one: a collapsed row per other known Log Hub ("click to switch", or which open
  projects upload there, and signed in / not signed in for a remote one; context: Switch, Remove
  from list), then "Connect to another Log Hub…".

### Panel frame (host side)

- **Light only.** The framed pages (panel, Sessions view) are the web UI, which has no dark theme
  yet, so in a dark VS Code they stay light (documented in `user-docs/vscode-extension.md`). The
  test VS Code of `@S-VSC-01` runs `Default Light Modern` for that reason. Following the VS Code
  theme is task `2026-12-22-dark-theme`.
- Before loading any frame the host calls `POST /api/v1/auth/identify` with the FR-0 email
  (`LogHubSession`). That creates the user if needed and accepts granted invitations, so the
  server's hint stays find-only.
- `embedTarget` picks what a frame view shows: "No local Log Hub found" (no email / nothing
  found), the sign-in notice (mode ≠ `none`), "Update Log Hub to see Live here" / "This Log Hub is
  too old to show inside VS Code" (no `vscode-embed-1`), or the frame. For a too-old server
  `tooOldAdvice(releases, detector)` says `update` (a newer release exists: Update… and Open in
  browser), `wait` (the latest release is not newer: only Open in browser, "X is the latest
  release and does not support it yet") or `unknown` (Update… kept). The Servers tree shows an
  "Update to X…" row only when a newer release is known.
- Frame URL: `<url>/#<path>?embed=vscode&as=<email>` (`embedUrl`); "Open this page in browser"
  (`logHub.panel.openInBrowser`, an `editor/title` button shown while the panel is the active
  editor — no strip above the frame) drops both parameters (`browserUrl`).
- The webview page's CSP allows `frame-src` for the configured origin only; a new origin rebuilds
  the page. `frame-host.ts` relays a `message` event only from the inner frame on that origin, and
  the host checks the origin again (`views/frame-view.ts`) before acting; `parseEmbedMessage`
  accepts only `open` with a route path and `selection` with a positive integer or null.
- Loading cover and load guard: a new frame is covered by "Loading Log Hub…" until it posts
  `ready`; one that posts no `ready` within 20 s (`FRAME_LOAD_TIMEOUT_MS` in
  `frame-host.ts`: a broken build, a script error, a blocked frame) gets "Log Hub did not load in
  this view" with Retry and Open in browser over it, never a blank box.
- Offline veil: when the status poll loses the server the panel greys out the last content under
  "offline since hh:mm" and the Live tree keeps its rows; going offline also re-runs detection, so
  the Servers tree stops saying "running" ("Local server" says "not found"). `LiveMonitor.onDidRecover`
  reloads the panel and the tree and re-runs detection when it answers again.
- **Badge / status bar** (`live.ts`): polls `/otel/live/status` every 10 s (the web UI's
  `LIVE_STATUS_POLL_MS`), only while the window is focused and a Mode 1 Log Hub was detected; backs
  off to 30 s while offline. Live → view badge N with tooltip "Live now: N sessions · M agents ·
  $x" and status bar `$(pulse~spin) Log Hub · Live N · M agents · $x`; otherwise none.
- **View Claude Sessions** (`viewSessionsTarget`; the Sessions view's "…" menu and the palette):
  `#/repos/<id>` of the last selected tree row
  or `selection` message, else the
  current connected folder's repository from `GET /api/v1/repositories/lookup?repo=<raw>`, else
  `#/main` (also on a 404 from an older server).

### Contract with the web UI and the server

The complete list (every route, capability, client route and message, with what the extension
does without each) and the compatibility rules: [VS Code Extension ↔ Log Hub API
Contract](vscode-extension-api-contract.md), checked by `node scripts/check-vscode-api.js` (skill
`vscode-api-compat`). The table below explains the main pieces.

| Piece | Where | Rule |
|---|---|---|
| Hash parameters `embed=vscode`, `as=<email>` | client `viewer/lib/embed-mode.ts` (`installEmbedMode`, first thing in `main.tsx`) | Read once at boot and kept for the life of the page (in-app navigation drops them from the URL, embed mode stays). Without `embed=vscode` nothing changes |
| `X-LogHub-Identify-As: <email>` | client: boot-time `fetch` wrapper adds it to every same-origin request; server: `IdentifyHintMiddleware` | A session cookie never sticks in the webview frame, so every request names its user. Honoured only in `AUTH_MODE=none`, for a localhost, unauthenticated request naming an existing enabled user; `req.logIn(user, {session: false})`. Details: [authorization § identity hint](authorization-and-authentificaiton.md#mode-1-identity-hint-x-loghub-identify-as). Header name is a registered twin |
| Frame → parent messages | client `postEmbedMessage` (`window.parent.postMessage({source: 'loghub', …}, '*')`) | `{type: 'open', path}` — a link clicked on `/embed/live` (`useOpenLiveTarget`), never navigates in the frame; `{type: 'selection', repoId}` — the selected Live node changed; `{type: 'ready'}` — posted once by `main.tsx` after the first render, on every route. Paths and ids only. An older web UI that never posts `ready` only means the host shows its "did not load" notice after 20 s |
| `#/embed/live` | client `EmbedLivePage` (repository-tabs chunk) | Bare Live page, see [client routing](client-routing-and-layout.md#embed-mode-and-embedlive) |
| `auth=bearer` + `auth-request` / `auth` messages | client `installEmbedMode` → `installBearer`; host `webview/frame-host.ts` | FR-12: the frame posts `{source: 'loghub', type: 'auth-request'}`; the extension's page answers `{source: 'loghub-host', type: 'auth', token}` with `postMessage(…, <configured origin>)` to that iframe only, and the client accepts it only from `window.parent`. Same-origin requests wait for it (at most 15 s) and carry `Authorization: Bearer`. The token is never in a URL |
| Sign-in failure | client `EmbedSignInFailed` | A 401 from `/auth/me` in embed mode shows `Log Hub could not sign you in as <email> — check the email in Servers` (with `auth=bearer`: `Log Hub did not accept the VS Code sign-in — sign in again in Servers`), never the identify form; "Edit email" / logout are hidden |
| `frame-ancestors 'self' vscode-webview: vscode-file:` | server `security-headers.ts` + `main.ts` (one constant) | Lets desktop VS Code frame the app; `X-Frame-Options: DENY` stays, websites still cannot frame it |
| `capabilities: ["vscode-embed-1"]` | `GET /health/version` | The extension frames only a server that reports it; an older server gets the "too old" / "Update Log Hub to see Live here" states |
| `capabilities: [… "vscode-remote-1"]` | `GET /health/version` | FR-12: the server has `#/vscode/authorize`, `POST /api/v1/vscode/auth/code` / `token` and the Bearer middleware. Without it "Connect to another Log Hub…" on another machine says the server cannot sign in VS Code yet and offers the browser |
| `capabilities: [… "vscode-sessions-1"]` | `GET /health/version` | The client has `#/embed/sessions` and hides the top nav, repository header and tab bar of a `panes=0` session. Without it the Sessions view says the Log Hub is too old (`SESSIONS_TOO_OLD_NOTE`) and offers the repository page in the browser instead of framing the whole app |
| `vscodeApi: 3` | `GET /health/version` | The VS Code API version (one capability per level, see the contract article → API versions). An older server lacks it; `serverApiVersion` derives it from the capabilities. Shown in the Servers tree tooltip, with "update this Log Hub" when below the extension's `EXTENSION_API_VERSION` |

The panel keeps normal in-app navigation; only `/embed/live` turns link clicks into `open`
messages.

## Remote sign-in (FR-12)

A Log Hub on another machine (any host that is not `localhost` / `127.0.0.1` / `[::1]`), or a
local one in a sign-in auth mode, cannot use identify. "Connect to another Log Hub…" (or **Sign in
in the browser…** under its Servers row) signs in gcloud-style:

1. `GET <url>/health/version` must list `vscode-remote-1`, else the browser is offered.
2. `RemoteAuth.signIn`: a PKCE verifier / S256 challenge, a random `state`, a one-shot HTTP
   listener on `127.0.0.1:<random port>/callback`; `vscode.env.openExternal(<url>/#/vscode/authorize?challenge&redirect&state&client)`.
   The user signs in there as usual and presses **Allow**; the page gets a code
   (`POST /api/v1/vscode/auth/code`) and redirects the browser to the listener, which answers
   "Signed in, return to VS Code" only for the expected `state`. Cancel, timeout (5 min) or no
   listener → the paste fallback (`urn:loghub:paste`: the page shows the code, VS Code asks for it
   in a password input box).
3. `POST /api/v1/vscode/auth/token {code, codeVerifier, redirectUri}` → `{token, keyId, keyName,
   email}`, stored in SecretStorage under `logHub.remote.<origin>`; the server is added to the
   Log Hubs list and this window switches to it.
4. Every detection checks the token with `GET /api/v1/auth/me` (Bearer): 401 / 403 → forgotten,
   one warning "no longer valid … sign in again"; no answer keeps it. With a valid token
   `Detection.signedInAs` is the email, `probe.supported` is `true` (the views and Connect work)
   and there are no kit actions; the kit's managed check runs only for a URL on this computer.
5. Sign out (right-click on the Servers row, `logHub.signOut`) revokes the token with
   `DELETE /api/v1/api-keys/<keyId>` and deletes the secret. The token also shows in the web UI's
   My API Keys as "VS Code · VS Code on <host> · <nonce>" (`kind: 'vscode'`).

Servers tree for such a server: "Log Hub at <host>" (icon `remote`, "signed in" / "not signed
in" / "not reachable") with "Signed in · <email>" (or "Sign in" with **Sign in in the browser…**)
instead of "Your email", "Log Hub is running · version X" with **Open Log Hub**, then the project
rows. No FR-0 email is needed; Live polling runs on the token. Connect creates the project's hook
key with the Bearer and installs the hook with that server's URL.

Not signed in to a server that has `vscode-remote-1`: the embed target is `sign-in` with
`canSignIn: true`, so Live and Sessions say "Sign in to it in Servers" and the panel shows
**Sign in…** (frame action `signIn` → `logHub.signIn`) next to Open in browser. Without the
capability only Open in browser is offered (`SIGN_IN_NOTE`).

`Detector.refresh()` called while a detection runs queues one more detection after it instead of
returning the running one: signing in stores the token and then switches the window's Log Hub, each asking
for a refresh, and the second must see the new URL.

Never in a URL, a setting, a log line or a file: the token. The authorize URL carries only the
challenge, the loopback redirect, the state and the client name; the code is single-use, lives
5 minutes and is useless without the verifier.

## Tests

- Algorithm: `src/__tests__/decisions.algo.test.ts` runs every row of
  `docs/algorithm-examples/vscode-extension-decisions.json`.
- Scenario `@S-VSC-01` (`tests/scenarios/vscode/s-vsc-01.spec.ts`, helpers
  `tests/scenarios/helpers/vscode.ts`): installs the packaged `.vsix` into a separate VS Code
  downloaded by `@vscode/test-electron` (own user-data and extensions dirs under `tmp/`) and drives
  it with Playwright `_electron` against the scenario stand through `logHub.url` — non-destructive
  flows only: FR-0, detection, Connect of a fixture repo and a re-connect that keeps its key (the
  stand's real installer through npx, with a fake HOME and a fake `claude` for VS Code), a second
  window connecting a second repo (FR-9) with a session from each reaching the server, the native
  Live tree (the window's repository only; a live session elsewhere stays out), a node opened in
  the panel without the web UI's tree, the badge, the panel frame filling the editor
  (`expectFrameFillsView`, screenshots attached to the report), the "did not load" guard (the
  proxy serves the page without scripts), offline recovery, the FR-5a note on a non-Docker server
  and the older-server states.
- Install, update and stop are never run on a developer's host (port 5003 and the container name
  collide with any local Log Hub): the manual skill `vscode-dind-check` runs them in a Docker-in-Docker
  container with VS Code under xvfb, Try update of a hand-made Compose install included. The
  Windows path (`install.ps1`) is checked by hand.
