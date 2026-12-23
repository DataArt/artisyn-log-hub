---
type: "Task"
title: "VS Code Extension for Log Hub"
description: "A VS Code extension that installs or reuses a local Log Hub, updates it in one action, shows it in a panel and connects several workspace projects to it."
---
# 2026-12-19: VS Code Extension for Log Hub

**Status:** done
**Archived:** 2026-12-23
**Priority:** medium
**Type:** feature
**Module(s):**
**Owner:** denis.tsyplakov
**Created:** 2026-12-19
**Tracker:** GH-262 https://github.com/DataArt/artisyn-log-hub/issues/262

## Description

A VS Code extension for Log Hub, to make Log Hub integration fully transparent for VS Code users.

The extension is a thin helper over the existing installation path, not a new way to run Log Hub:
the server and Postgres keep running in Docker, independent of VS Code, so hooks keep uploading when
Claude Code runs outside the editor. It is not for offline/bunker installs — the regular install kit
stays the offline path. Cookies/login in the panel webview are not critical (local silent login in
`AUTH_MODE=none`). Rough estimate ~1.5 weeks.

## Functional Requirements

- **FR-0 Identity first.** Before doing anything else (install, connect, panel sign-in) the
  extension asks the user for the email it will use with the local Log Hub, right in the
  extension's own view (not a terminal prompt). The field is prefilled with the email of the
  account the user is signed in to in VS Code when one is available, otherwise with
  `git config user.email`; the answer is stored and reused for identify, API key creation and the
  panel sign-in.
- **FR-1 Detect.** On activation the extension checks whether a local Log Hub answers
  `GET /api/v1/auth/config` on the configured local URL, which version it runs, and whether Docker
  (engine + Compose v2) is available.
- **FR-2 Reuse.** If a local Log Hub is already running, the extension uses it and never installs a
  second copy.
- **FR-3 Install with consent.** If none is found and Docker is available, the extension offers to
  install Log Hub locally. Before installing it shows what will be done (install folder, ports,
  containers) and proceeds only after explicit consent. It runs the existing install kit
  (`install.sh` / `install.ps1`, kit from GitHub Releases, image from GHCR) with `AUTH_MODE=none`,
  into the kit's own default install folder (`$HOME/artisyn-log-hub`, on Windows
  `%USERPROFILE%\artisyn-log-hub`) — the extension does not invent a folder of its own, and it
  looks for an existing install in that same folder.
- **FR-3a Resource budget.** An extension-installed Log Hub runs with `LOGHUB_WORKERS=2` and an app
  container memory limit of 1 GiB (2 workers × 512 MiB, matching the worker-count algorithm);
  Postgres gets no limit. The consent dialog shows both read-only. They reach Docker through a
  backward-compatible kit change that is part of this task: optional
  `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}` in `release-template/docker-compose.yml` (unset = no
  limit, so existing installs are unchanged), and `install.sh` / `install.ps1` copy optional
  `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` env vars into the `.env` they generate on first install
  only. The extension passes them as env vars and never writes `.env` itself.
- **FR-4 No Docker.** If Docker is missing or not running, the extension shows a short message that
  a local install needs Docker and installs nothing — no install guidance, no workarounds.
- **FR-5 Status / Update / Stop.** Commands show the local Log Hub status (running version, up/down),
  update it in one action through the same installer path, and stop it. For a running Log Hub that
  is not in the kit's default install folder (dev server, hand-made compose, non-Docker), Stop is
  disabled and the view says "Not installed by this extension", while the panel, Connect and the
  Live view keep working. Whether it can still be updated is FR-5a.
- **FR-5a Try update of a Log Hub the extension did not install** (owner, 2026-12-22). The view
  still says the extension did not install it, and offers **Try update…**, which moves the Log Hub
  image to the latest release. It is offered only when the container that publishes the detected
  port was started by Docker Compose from a Log Hub app image (`…/artisyn-log-hub`, any registry)
  and exactly one `image:` line across that Compose project's files names that image literally;
  otherwise the note says why not (not a Docker container, not Compose, not the Log Hub image, the
  compose file cannot be read, the image is not on exactly one line) and no button is shown.
  Try update has the FR-6a confirmation (one-way migrations, connected projects); Safe update is
  offered only when the project has a `db` service. It changes only that one line (indent, quotes,
  comment and line endings kept; the old file is kept as `<file>.vscode-prev`), then runs
  `docker compose pull` and `up -d` for that one service, under the kit lock. It succeeds when
  `/health/version` answers with the new version; otherwise it puts the old file back, starts the
  service on it again and keeps any backup. The replaced image is removed only when unused (FR-6b).
  It never touches `.env`, other services or the database. The FR-6 update notification offers
  "Try update…" for such a Log Hub, and "Update local Log Hub" runs Try update there.
- **FR-6 Easy update of an existing install.** When a newer Log Hub release exists than the running
  one, the extension says so and offers the one-action update; the update upgrades forward (DB
  migrations run on start) and keeps hooks of older versions working.
- **FR-6a Update safety.** The update confirmation warns that migrations are one-way and does not
  back up by default (a backup is large and most users would never clean it up). It has a
  **Safe update** checkbox: when ticked, the extension first checks free disk space (DB size plus
  the new image; if short it refuses and names the shortfall), then writes a compressed
  `pg_dump -Fc` (via `docker compose exec db`) to `<install>/backups/<old-version>-<timestamp>.dump`,
  showing its path and size. Once the updated server is up and healthy (`GET /health/version`
  answers with the new version) it deletes that backup by itself; if the update fails, the backup
  is kept and its path is shown.
- **FR-6b Image cleanup.** After a successful update the extension removes the previous Log Hub
  app image it replaced (by exact repo:tag / image ID, never a global prune), because most users
  are short of disk space.
- **FR-6c Hook upgrade offer.** After a server update the extension offers a one-click hook
  `upgrade` for each connected open folder whose hook is older than the server's.
- **FR-7 Panel.** A Log Hub panel shows the local Log Hub UI (webview on localhost), plus an
  "Open this page in browser" button in the editor title bar (no strip above the page). While a
  page loads the panel says "Loading Log Hub…", never a blank box.
- **FR-8 Connect project.** A "Connect project" action connects the current workspace folder to the
  local Log Hub by running `artisyn-hooks-installer` for it against the local server URL. Every
  newly connected folder gets its own new API key (named `vscode-<folder name>`); the extension
  stores no keys itself — the key lives only in that folder's hook config. Re-running Connect on an
  already connected folder keeps the key its hook already holds. Connect installs nothing until the
  user has accepted the Data Collection Notice (owner, 2026-12-22): if the FR-0 email has not
  accepted it yet, Connect opens the panel on the notice (the browser for a server without
  `vscode-embed-1`), says "read and accept the data collection notice in the Log Hub panel first"
  with a **Connect now** button, and stops; a failed check of the notice does not block Connect.
- **FR-9 Several projects at once.** Several workspace folders / VS Code windows can be connected
  and used at the same time against the one local Log Hub; the extension shows which open projects
  are connected.
- **FR-10 Publishing.** The extension is published to the VS Code Marketplace and Open VSX.
- **FR-11 Live telemetry in the Activity Bar.** The extension adds a Log Hub icon to the VS Code
  Activity Bar (its own View Container) with two views: **Live** (this FR) and **Local server &
  projects** (FR-0 … FR-9). Changed by the owner on 2026-12-22:
  - *A native tree of this window's repositories.* The Live view is a native VS Code tree view, not
    a webview. It lists the live nodes of `GET /api/v1/otel/live` (OTEL data only) for the
    repositories of this window's connected folders, repositories at the top, then sessions, then
    agents, each with its cost; the home and team levels and every other repository stay out. A
    title button "Open Log Hub in browser" is the way to the server-wide view.
  - *A node in the editor.* A click on a node opens, in the FR-7 panel, the inside of the web UI's
    Live modal for that node: its view, KPIs, charts and details, without the modal's tree
    (`#/embed/live?live=<key>&tree=0`). The extension never re-implements the KPIs, charts or
    details; its own code is the tree, the badge / status bar counters and the notices. The tree and
    the panel sign in with the FR-0 email.
  - *A frame that does not load.* The web UI posts `ready` to the extension once it has booted; a
    frame that stays silent for 20 s gets "Log Hub did not load in this view" with Retry and Open in
    browser instead of a blank box.
  - *Older servers.* A Log Hub without the `vscode-embed-1` capability shows in the Live tree
    "Update Log Hub to see Live here"; the badge and status bar still work. When the latest release
    is known and is not newer than the running Log Hub (no update would help), the tree says "Live
    here needs a later Log Hub release (X is the latest)." and the panel offers only Open in browser
    — never an Update… that would answer "Nothing to update". The Servers tree shows an Update row
    only when a newer release is known.
  - *Icon states.* The container icon itself is static (VS Code cannot animate or swap it).
    Idle: no badge. Live: a view badge with the live session count and a tooltip
    "Live now: N sessions · M agents · $x", plus a status bar item with an animated codicon and the
    same figures. Not found / not signed in / offline: no badge.
  - *Placeholders* (the tree's message line). Before the FR-0 email is set or when no Log Hub is
    found: "No local Log Hub found"; with no email: "Set your email in Servers to see Live
    here." No connected folder in the window: "No project in this window is
    connected to Log Hub…". A connected folder whose repository has no session yet: "Connected.
    Sessions show up here once Claude Code runs in this folder." Nothing live in the window's repositories: "Nothing is live in this
    window's repositories…". Server stops answering: the last tree stays under "Offline since
    hh:mm", the panel greys out, and the icon returns to idle.
  - *Whose data.* For the badge counters the extension host tells the server who it is: one
    password-less `POST /api/v1/auth/identify` with the FR-0 email (the same call the login page
    makes in `AUTH_MODE=none`), the returned cookie kept in memory and re-sent; on a 401 it simply
    identifies again. No server change.
  - *Polling.* The extension host polls `GET /api/v1/otel/live/status` (badge) every 10 s (the web
    UI's `LIVE_STATUS_POLL_MS`) while the window is focused and a Log Hub was detected, and
    `GET /api/v1/otel/live` (tree) at the same interval only while the Live view is also visible;
    both pause while the server is down. This is an explicit exception to the "no tight polling"
    rule, which covers only the `auth/config` probe. The panel's data polling is the web UI's.
  - **View Claude Sessions** opens the FR-7 panel: from a selected repository / session / agent
    node, on that repository's page (`/repos/<repoId>`); with nothing selected, on the current
    workspace folder's repository if it is connected, otherwise on `/main`.

![FR-11 Activity Bar icon states, side-bar Live view and View Claude Sessions](wireframes/activity-bar-live.svg)

![Log Hub sidebar view and status bar item](wireframes/sidebar-view.svg)

![Install consent dialog, install progress and "Docker is required" message](wireframes/install-consent.svg)

![Log Hub panel webview with Open in browser and update notification](wireframes/panel-webview.svg)

## Non-Functional Requirements

- Transparency: a VS Code user gets from nothing to a connected project and visible logs with a few
  clicks and no manual terminal steps.
- Local only: the extension only talks to a Log Hub on the local machine; its only outbound calls
  are to GitHub Releases and GHCR, for install, update and the latest-release check.
- Nothing is installed or changed without the user's consent.
- Backward compatibility: any server or hook change needed for the extension keeps older hooks and
  older installs working.

## Acceptance Criteria

- [ ]  FR-0: on first use the extension's view asks for the email before anything else, prefilled
  from the VS Code account (or `git config user.email`); the answer is reused afterwards.
- [ ]  FR-1: with Log Hub running locally the extension reports it as found (with its version);
  with it stopped it reports it as not found; Docker presence is reported correctly in both cases.
- [ ]  FR-2: with Log Hub already running, no install is offered and the panel and Connect work
  against the existing instance.
- [ ]  FR-3: on a machine with Docker and no Log Hub, the install is offered, shows folder / ports /
  containers, does nothing on decline, and after consent ends with a running local Log Hub in
  `AUTH_MODE=none`.
- [ ]  FR-4: on a machine without Docker (or with the daemon stopped) the user sees the short
  "Docker is required" message and nothing is installed.
- [ ]  FR-5: Status shows version and state; Stop stops the containers; Update brings the install to
  the latest release.
- [ ]  FR-6: an install of an older release is detected as outdated, the one-action update upgrades
  it, existing data is preserved, and a hook of the previous version still uploads after the update.
- [ ]  FR-6a: with **Safe update** ticked a backup is made before the update and is gone after a
  healthy start; with it unticked no backup is made and the one-way warning was shown.
- [ ]  FR-6b: after a successful update the replaced app image is removed and no other image is
  touched.
- [ ]  FR-6c: after a server update a connected open folder with an older hook gets a one-click
  hook upgrade offer.
- [ ]  FR-7: the panel opens the local Log Hub UI inside VS Code; "Open this page in browser" (editor
  title bar) opens the same URL in the system browser; a loading page shows "Loading Log Hub…".
- [ ]  FR-8: after "Connect project", a Claude Code session in that workspace appears in the local
  Log Hub.
- [ ]  FR-9: two different projects, opened in two VS Code windows and both connected, upload
  sessions concurrently and both show up in the local Log Hub; the extension lists both as connected.
- [ ]  FR-10: the extension is installable from the VS Code Marketplace and from Open VSX.
- [ ]  FR-3a: a fresh extension install has `LOGHUB_WORKERS=2` and a 1 GiB app memory limit in its
  `.env`; an existing install updated by the new kit keeps no limit; an update that runs a
  post-upgrade backfill finishes without OOM restarts of the app container.
- [ ]  FR-5: for a Log Hub outside the default install folder, Stop is disabled with the "Not
  installed by this extension" note, and the panel and Connect still work.
- [ ]  FR-5a: a Log Hub run by a hand-made Compose project with one literal `…/artisyn-log-hub:<tag>`
  image line gets Try update, which leaves only that line changed and the new version answering; a
  failed start puts the old file back and the old version answers again; a dev server or a
  non-Compose container gets no button and a note saying why.
- [ ]  FR-11 live: with a Claude Code session running in a connected project, the icon has a badge
  with the live session count, the status bar item animates, and the native Live tree lists that
  repository and the session with its cost; a live session of a repository no window opens is not
  in the tree.
- [ ]  FR-11 node: a click on a node opens its view, KPIs, charts and details in the panel, without
  the web UI's tree, filling the editor.
- [ ]  FR-11 idle: with nothing running there is no badge and the tree says "Nothing is live in this
  window's repositories".
- [ ]  FR-11 unavailable: with no Log Hub found, or the server stopped mid-session, there is no badge
  and the tree shows "No local Log Hub found" / its last rows under "Offline since hh:mm"; the
  Servers tree no longer says "running" for a server that stopped answering.
- [ ]  FR-11 blank frame: a panel frame whose page never boots shows "Log Hub did not load in this
  view" with Retry and Open in browser.
- [ ]  FR-11 identity: the Live view shows the sessions of the FR-0 email; after a server restart it
  recovers on the next poll without user action.
- [ ]  FR-11 shared code: a node's view is the web UI's Live route (`tree=0`) in the panel, and the
  extension package contains no KPI / chart / details code; against a server without
  `vscode-embed-1` the tree shows "Update Log Hub to see Live here" and the badge still works.
- [ ]  FR-11 navigation: "View Claude Sessions" opens the panel on the selected node's repository
  page, or on the current folder's repository (or `/main`) with nothing selected.

## Open Questions

None.

## Common sense considerations

- API key in `AUTH_MODE=none`: the extension calls `POST /api/v1/auth/identify` (localhost only),
  then `POST /api/v1/api-keys`, and passes the key to the installer; no server change is needed.
- Running version comes from `GET /health/version` (public, no auth, no `/api/v1` prefix);
  `/api/v1/auth/config` gives presence and auth mode only.
- Latest release comes from GitHub Releases `releases/latest`, checked at most once per 24 h, cached
  and shared across windows; offline or rate-limited means no update prompt and Status shows "latest
  version unknown".
- The local `/api/v1/auth/config` probe runs on activation, on window focus and on user actions —
  no tight polling (the FR-11 live polling is the one stated exception).
- Default local URL is `http://localhost:5003` (as published by the kit); a `logHub.url` setting
  overrides it for detecting an existing instance; a fresh install always uses 5003.
- Something answering on the local port with no valid Log Hub `auth/config` JSON is reported as
  "port 5003 is in use by something else", and no install is offered.
- The install kit is downloaded from `releases/latest/download/`: `install.sh` on Linux / macOS,
  `install.ps1` via `powershell -ExecutionPolicy Bypass -File` on Windows, run non-interactively
  with `INSTALL_DIR` set; `AUTH_MODE=none` comes from the `.env` the kit generates on first
  install, and the extension never edits an existing install's `.env`.
- An install or update succeeds when the script exits with code 0 and
  `GET /health/version` answers (with the new version, for an update); the extension notes
  that post-upgrade background jobs may keep the machine busy for a while.
- The extension supports only `AUTH_MODE=none`; it is a quick local start for a developer. For a
  local instance in any other auth mode it only says "This Log Hub uses sign-in — use it in the
  browser" and offers Open in browser: no panel frame, Live view, badge, Connect, Update or Stop.
  A remote or shared Log Hub is used in the browser.
- "Connect project" runs the installer the local server serves
  (`npx "<url>/static/artisyn-hooks-installer.tgz?v=<hook version>" install --server-url <url> --api-key <key>`) with explicit `--otel-traces` / `--otel-existing` values and no TTY; without
  Node.js / npx it shows a short "Node.js is required" message and changes nothing.
- A folder is "connected" when its effective server URL — `serverUrl` from the gitignored
  `.artisyn/config/log-hub.local.json` if present, else from `.artisyn/config/log-hub.json` —
  equals the local URL (trailing slash ignored); the same rule drives the "already points at another
  Log Hub" check. The hook version for FR-6c is read from the installed plugin under
  `.artisyn/marketplace/plugins/log-hub-hooks/`.
- If a folder's hook already points at another Log Hub, Connect shows that URL and asks before
  switching; re-running Connect on a connected folder refreshes the hook.
- In a multi-root workspace each folder is connected separately; with no folder open, Connect is
  disabled.
- Installer output streams to a "Log Hub" Output channel; a non-zero exit shows one notification
  with the last error line and "Show log"; a half-finished install folder is left in place, never
  deleted.
- Install and update are serialized across windows by a lock in the extension's global storage;
  other windows show "an install/update is already running in another window" and re-detect after.
- Stop and Update ask for confirmation, naming that every connected project uploads to this server;
  other windows pick up the new state on their next probe.
- Stop is disabled for a Log Hub outside the kit's default folder (FR-5); Update becomes Try update
  when its Compose file names the Log Hub image on one line (FR-5a, owner 2026-12-22).
- FR-11 says whose data to show with one password-less identify call; no server change.
- FR-11 polls at the web UI's intervals, only while focused / visible.
- One API key per connected repository, created on its first Connect; the extension stores none.
- FR-11 Live view is a native tree of the window's repositories; a node opens the web UI's Live
  route without its tree in the panel (owner 2026-12-22); no second implementation of KPIs, charts
  or details in the extension.
- "View Claude Sessions" opens `/repos/<repoId>` for a selected node, else the current folder's
  repository or `/main`.
- The Activity Bar icon is static; live state is a view badge plus an animated status bar item.
- The Log Hub View Container holds three native tree views: Live, Sessions and Servers
  (hands-on round 2026-12-22, replacing the earlier "Local server & projects" webview).
  - *Sessions*: every session of the window's connected repositories (no cap, no "All sessions"
    row), grouped by branch (default), day or none, with a text filter; a row reads
    "<when> · <cost>" with the first prompt as description and a tooltip with start, last
    activity, duration, branch, user and cost. A click opens the session in the panel with
    `panes=0`, which hides the web UI's left menu and session list (embed mode only).
  - *Servers*: "Local server" with its setup steps as children (Your email, the Log Hub step,
    "Project <folder>" rows), each with a check mark when done and one child action when not;
    Update / Try update / Stop / Reconnect also in the right-click menu. Then "Connect to another
    Log Hub…": another address on this computer switches `logHub.url`; a remote host is answered
    with a browser sign-in (FR-12 below).
- **FR-12 — Remote sign-in** (owner request 2026-12-22, gcloud-style). For a Log Hub on another
  machine (or in a sign-in auth mode) "Connect to another Log Hub…" opens the server's
  `#/vscode/authorize` page in the default browser; the user signs in and presses Allow; the code
  comes back through a loopback listener on `127.0.0.1:<random>` (or is pasted) and is exchanged
  with its PKCE verifier for a token: an `api_keys` row of kind `vscode`, listed and revocable in
  My API Keys. The token lives in VS Code's SecretStorage only and signs requests in with
  `Authorization: Bearer` — the extension's API calls and, through a `postMessage` hand-over,
  its frames (never in a URL). It stays valid across VS Code and server restarts; a revoked token is
  noticed at the next detection and forgotten. A hook key never signs anyone in. Servers shows "Log
  Hub at <host>" with "Signed in · <email>" and Sign out (revokes). The server advertises
  `vscode-remote-1`; with an older server the extension offers the browser.
- FR-3a: app memory limit 1 GiB, no Postgres limit, shown read-only.
- The kit change that carries `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` is part of this task.
- FR-6a backup: `pg_dump -Fc` with a free-space check, deleted after a healthy start.

## Notes

<!-- Append timestamped notes here as work progresses -->

- 2026-12-22 — owner follow-ups after hands-on testing:
  - **Sessions view = the web session list.** The native Sessions tree (with its own text filter
    and group commands) is replaced by a webview that frames `#/embed/sessions` — the web
    `SessionListPanel` with its view modes, tag filters and prefs. A click opens the session in
    the panel with `panes=0`.
  - **Several Log Hubs, one per window.** Servers keeps a list of Log Hubs (local + added). Each
    window has its own active one: switched by hand (remembered per workspace) > the Log Hub the
    first open folder's hook uploads to > the `logHub.url` setting. Switching one window never
    moves another. To connect a repository to another Log Hub: switch, then "Connect to this Log
    Hub…". Rule rows VX-W01..W08 in `vscode-extension-decisions.json`.
  - The release builds the `.vsix` as a release asset (`artisyn-log-hub-vscode-<extension
    version>.vsix`, in SHA256SUMS, VirusTotal-scanned, attested); the Marketplace job publishes
    that same file.
  - 2026-12-22, owner: an intermediate release 1.7.0 ships the extension as an unannounced
    ("shadow") release asset — not in the user docs' navigation, not in the kit README, not in the
    marketplaces. The extension has its own semver, starting at 0.0.1.
  - 2026-12-22, owner: from 0.0.2 every release publishes the extension to the VS Code Marketplace
    (publisher `tsyplakov-labs`, secret `VSCE_PAT`); the shadow gate (repository variable) is
    gone. Open VSX is not set up for now (no `OVSX_PAT`, that step is skipped with a warning).
  - 2026-12-22, owner: the extension is updated almost always, the server often is not. The server
    announces a VS Code API version (`vscodeApi` in `/health/version`, one capability per level);
    the extension supports every level down to 0. Contract and checks:
    `docs/knowledgebase/vscode-extension-api-contract.md`, `node scripts/check-vscode-api.js`,
    skill `vscode-api-compat`.
