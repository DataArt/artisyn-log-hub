# Implementation plan — VS Code Extension for Log Hub

## TL;DR

- **New package: `vscode-extension/`.** It is a top-level TypeScript package bundled with esbuild,
  as the hook is.
  - New dev dependencies: `@types/vscode` and `esbuild`. The release job runs `@vscode/vsce` and
    `ovsx` through `npx`, so they are not dependencies.
  - It is not part of `npm run build` or `dist/`.
  - Its typecheck and algorithm tests join the `static` group of `repo-health-checks.json` and the
    `checks.yml` CI workflow.
  - Rejected: treating it like `work-hub/`, whose checks are off by default. This extension is part
    of Log Hub and changes alongside the server and client.
- **Publishing.** A new `vscode-extension` job in `release.yml` builds the `.vsix` and publishes it
  to the VS Code Marketplace and Open VSX.
  - It runs only after the `publish` job, because a marketplace publish cannot be taken back.
  - Pre-release tags are skipped, because the Marketplace takes no semver pre-release versions.
  - The extension's version is the release version.
  - Each target is skipped, with a warning, when its token secret (`VSCE_PAT` / `OVSX_PAT`) is
    missing.
  - The owner has to create the publisher accounts and add the secrets.
- **Server: allow framing by desktop VS Code only.** `frame-ancestors` becomes
  `'self' vscode-webview: vscode-file:`, and `X-Frame-Options: DENY` stays for old browsers.
  - A PoC showed that CSP overrides XFO in Chromium, and that web pages cannot have these schemes.
  - Rejected: dropping the anti-framing headers.
- **Server: a Mode 1 identity hint header, `X-LogHub-Identify-As: <email>`.** A new global
  middleware honours it for a local request that has no session. The middleware is registered
  after session/passport and before every guard, because `AutoIdentifyGuard` guards only
  `/auth/me` and every data route needs a session. It finds an existing user only (it never
  creates one), applies to that one request only, and writes no session.
  - When the header names no enabled user, the request stays unauthenticated, with no
    auto-identify. That way the frame never shows another person's data.
  - Why: the PoC showed that the `SameSite=Lax` session cookie never sticks inside a webview frame.
    Without the header, the frame would always show the only user or user #1, not the FR-0 email.
  - Rejected: `SameSite=None` on the session cookie, because it widens CSRF for every browser tab.
- **The extension supports only `AUTH_MODE=none`.** This is the owner's decision of 2026-12-19:
  the extension is a quick local start for a developer. A local instance in any other auth mode
  gets only a notice, "This Log Hub uses sign-in — use it in the browser", plus Open in browser.
  The extension loads no frame, offers no Connect, shows no badge and offers no Update or Stop.
  - Rejected: `SameSite=None`, for the CSRF reason above. A frame login cannot persist without it.
- **Server: two small additions.**
  - `GET /health/version` gains an additive `capabilities: ["vscode-embed-1"]` field, which the
    extension uses to detect embed support. Version comparison fails on `dev` / `local` builds.
  - New `GET /api/v1/repositories/lookup?repo=` maps a folder's git remote or root path to a
    `repoId` using the ingest identity rule. Rejected: a client-side twin of `normalizeRepoUrl`.
- **Client: an embed mode, and a bare `/embed/live` route.**
  - The `?embed=vscode&as=<email>` hash parameters switch on a boot-time `fetch` wrapper that adds
    the hint header.
  - In-frame links and the selected Live node go to the extension by `postMessage`.
  - The route reuses the Live modal's components inside the existing repository-tabs lazy chunk.
    The client already has 10 lazy chunks, which is the maximum.
- **Kit: a backward-compatible change.**
  - The compose file gets `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}`. The PoC showed that unset means
    no limit.
  - `install.sh` / `install.ps1` copy `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` into `.env` on
    first install only.
- **External surface: additive changes only.**
  - Server: the framing header, the hint header, the `capabilities` field and the lookup route.
  - Client: a new `/embed/live` hash route.
  - Kit: one optional env var and one compose key.
  - New extension settings and commands, and new release workflow secrets.
  - Older hooks, installs and clients are unaffected. Older servers stay unframeable, and the
    extension handles that.

## Reference

[requirements.md](requirements.md). Research: [research/webview-embed.md](research/webview-embed.md)
and the PoC in `docs/pocs/2026-12-19-2034-webview-frame-cookies/`.

## Architecture decisions

### Extension structure

The extension is split into small modules:

- `state`: the email, the release cache and the lock.
- `detect`.
- `kit`: install, update, stop, backup and image cleanup.
- `connect`: Connect and the hook upgrade.
- `live`: the status poller, badge and status bar.
- `views`: the two webview views and the panel.

The decisions those modules make live in one pure module, `decisions.ts`, which imports nothing
from `vscode`. It has an algorithm doc and a rows file, so it can be tested under the project's
test policy.

`decisions.ts` and its test use erasable TypeScript syntax only, with `.ts` relative imports, as
`packages/` does. Node 26, which both local and CI use, runs them with `node --test` through its
built-in type stripping, with no build step.

### Frames and the user's identity

- The host always calls `POST /api/v1/auth/identify` with the FR-0 email before it loads any
  frame. That call creates the user if needed and accepts granted invitations, so the hint header
  can stay find-only.
- The hint path does not call `acceptGrantedInvitations`, because `identify` already did.
- In an auth mode other than `none`, the extension's only action is Open in browser. Both views
  show the "uses sign-in — use it in the browser" notice. There is no frame, no Connect, no badge,
  and no Update or Stop.
- The `frame-ancestors` relaxation applies in every mode. It is harmless, and it keeps the header
  independent of the configuration.

### Views

- **Local server & projects** (superseded on 2026-12-22 by the native **Servers** tree, see
  "Native trees" below) was a `WebviewView` with the extension's own plain HTML and TS (no
  React). It rendered:
  - the FR-0 email form;
  - the server section (status, version, auth mode, managed or not, update banner, buttons);
  - one row per open workspace folder.

  Rejected: a TreeView plus an InputBox. FR-0 asks for the form in the view itself.

  The wireframe's "Other windows connected to this server" section is dropped. No requirement
  asks for it and nothing provides its data.
- **Live** is a `WebviewView` that hosts an iframe of `<url>/#/embed/live?embed=vscode&as=<email>`.
  The wrapper page adds only:
  - the "offline since hh:mm" veil, driven by the host's status poll;
  - the placeholders "No local Log Hub found" and "Update Log Hub to see Live here".

  "Nothing is live right now" is the route's own empty state.
- **The panel (FR-7)** is a `WebviewPanel` that hosts an iframe of `<url>/#/<path>?embed=vscode&as=<email>`.
  On a server without `vscode-embed-1` it shows "This Log Hub is too old to show inside VS Code"
  with Update and Open in browser.

The webview CSP allows `frame-src` for the configured origin only. Every `postMessage` is checked
against that origin before the host acts on it.

### FR-0 email

- The email is prefilled from a silent `vscode.authentication.getSession('microsoft', …)` account
  label, when that label is an email. A GitHub session label is a login name, not an email, so it
  is not used.
- Otherwise it is prefilled from `git config user.email`.
- It is stored in `globalState`.

### Detection

Detection runs on activation, on window focus and on user actions:

1. `GET <url>/api/v1/auth/config`. A non-JSON answer, or JSON without a `mode`, means "port in use
   by something else".
2. `GET <url>/health/version`.
3. `docker version` and `docker compose version`.

The install is **managed** when two things hold:

- `<home>/artisyn-log-hub/docker-compose.yml` exists;
- the running `artisyn-log-hub` container's `com.docker.compose.project.working_dir` label equals
  that folder.

Otherwise Update and Stop are disabled with the FR-5 note.

### Release check, lock, install and update

- **Release check.** It calls GitHub `releases/latest`, the same URL as
  `log-hub-release.constants.ts`. The result `{tag, checkedAt}` is cached in `globalState`. The
  check runs only when the cache is older than 24 h. A failure keeps "latest version unknown".
- **Lock.** Install and update share one lock, the file `<globalStorageUri>/kit.lock` holding
  `{pid, startedAt}`.
  - It is created exclusively.
  - It counts as stale after 60 min, or when its pid is gone.
  - Other windows show the "already running in another window" note.
- **Install and update.**
  - The kit script is downloaded from `releases/latest/download/`.
  - It runs non-interactively with `INSTALL_DIR=<default>` and `VERSION=<tag>`.
  - A fresh install also gets `LOGHUB_WORKERS=2` and `LOGHUB_APP_MEM_LIMIT=1g`.
  - Output streams to the "Log Hub" Output channel.
  - The run succeeds when the script exits 0 and `/health/version` answers. For an update, it must
    answer with the new version.
- **Safe update (FR-6a).**
  1. Read `POSTGRES_USER` / `POSTGRES_DB` from the install's `.env`. The defaults are `postgres` /
     `a-log`.
  2. Get the DB size with `pg_database_size` through `docker compose exec -T db psql`.
  3. Estimate the new image as the size of the current app image.
  4. Compare the sum with free space on the install's drive, and refuse when it does not fit.
  5. Run `docker compose exec -T db pg_dump -Fc`, writing to `<install>/backups/<old>-<ts>.dump`.
  6. Delete the dump after a healthy start, or keep it and show its path when the update fails.
- **Image cleanup (FR-6b).** The old image is the `image:` value in `docker-compose.yml.prev`. It is
  removed with `docker image rm <repo:tag>` only when it differs from the new image and no
  container uses it. A failure is only logged.

### Connect (FR-8)

1. Check that `npx --version` works; otherwise show "Node.js is required".
2. Resolve the folder's git root with `git rev-parse --show-toplevel`. Outside git, show "Connect
   needs a git repository". The installer runs in this root.
   - For the repo lookup, the extension derives the same raw value the hook sends (the rule in
     `hook/.claude/telemetry_tool/git-context.js`): the `origin` remote, else the first remote,
     with userinfo stripped. When there is no remote, it uses the main repo root found from the
     git common dir, so a linked worktree resolves to the main checkout.
   - This makes a registered twin, with a row in `twins-and-cross-cutting-rules.md`.
3. Classify the folder with the connected rule from the requirements. When it points at another
   server, confirm before switching.
4. On a first Connect, or a switch from another server, the extension calls
   `POST /api/v1/auth/identify`, then `POST /api/v1/api-keys {name: "vscode-<folder>"}`. Connect
   exists only in `AUTH_MODE=none`.
5. Run `npx "<url>/static/artisyn-hooks-installer.tgz?v=<installer version>" install` in the git
   root with these flags: `--server-url <url>`, `--api-key <key>` (only when a new key was made),
   `--otel-traces=yes` and `--otel-existing=keep`.
   - stdin gets `"y\n"` and is closed. That answers the installer's `.claude/` prompt; no TTY.
   - Re-running on a connected folder passes no `--api-key`, so the installer keeps the existing
     key (`mergeConfigLocal`).

### Hook upgrade offer (FR-6c)

The installed hook version comes from the folder's
`.artisyn/marketplace/plugins/log-hub-hooks/.claude-plugin/plugin.json`. The server's hook
version comes from `GET /static/installer-version.json`. When the installed version is older, the
extension offers `npx "<url>/static/artisyn-hooks-installer.tgz?v=<ver>" upgrade` in the git root.

### Live (FR-11)

- **Badge poll.** The host keeps the cookie from `POST /auth/identify` in memory, and
  re-identifies once on a 401. It polls `GET /api/v1/otel/live/status` every 10 s, only while the
  window is focused and a Mode 1 Log Hub was detected. It backs off while the server is down.
- **In other auth modes** there is no badge and no frame. The views show the "use it in the
  browser" notice.
- **Status bar** text: `$(pulse) Log Hub · Live N · M agents · $x`. While live it uses a `~spin`
  codicon. The view badge shows N, with the requirements' tooltip.
- **View Claude Sessions** opens the panel on a repository page, using the first rule that
  applies:
  1. `#/repos/<repoId>` for the node last reported by the frame's `selection` message;
  2. the current folder's repository, found with the lookup route, when the folder is connected;
  3. otherwise `#/main`.

### Embed contract between the client and the extension

- **Hash query parameters.**
  - `embed=vscode` switches embed mode on.
  - `as=<email>` is the identity hint.
  - The SPA reads both once at boot and keeps them for the life of the frame.
- **Frame → parent messages** use `window.parent.postMessage(msg, '*')`. The payload holds only
  paths and ids:
  - `{source: 'loghub', type: 'open', path: '/repos/12/…'}`: a link was clicked inside the
    `/embed/live` frame. The extension opens that path in the panel.
  - `{source: 'loghub', type: 'selection', repoId: number | null}`: the selected Live node changed.
- **The panel** keeps normal in-app navigation. Only `/embed/live` turns link clicks into `open`
  messages.
- **Sign-in in embed mode.** When `/auth/me` answers 401, the SPA does not show the identify form,
  because a login cannot persist in the frame. It shows "Log Hub could not sign you in as
  <email> — check the email in the Log Hub view". "Edit email" and logout are hidden.
- **Header name.** The hint header name is used by both the client and the server. It is a
  registered twin, with a row in `twins-and-cross-cutting-rules.md`.

### Server

- The `frame-ancestors` value lives in one constant, used by both `security-headers.ts` and the
  `main.ts` middleware.
- The hint is handled by a global Express middleware, registered right after the
  session/passport middleware, so it runs before every guard. It acts only when all of these hold:
  - Mode `none`;
  - a localhost request;
  - not already authenticated;
  - a valid email in the header.

  It then finds the user by email (an enabled user only) and calls
  `req.logIn(user, { session: false })`.
  - When the header is present but names no enabled user, the request stays unauthenticated.
    `AutoIdentifyGuard` must also skip `autoIdentifyMode1()` when the header is present.
  - When the header is absent, the existing behaviour applies unchanged.
- The lookup route classifies the raw value with `isRawLocalPath`:
  - a local path becomes `toLocalRepoIdentity(user.email, raw)`;
  - any other value becomes `normalizeRepoUrl(raw)`.

  It then finds a repository the caller can see, using the same ownership rule as
  `GET /api/v1/repositories`. The route is declared before `:repoId`.

## External surface

### API

| Item | Contract | Compatible |
|---|---|---|
| `GET /health/version` (public) | Adds the field `capabilities: string[]`. This release answers `["vscode-embed-1"]`. Existing fields are unchanged. | Yes, additive. An older server lacks the field, and the extension treats it as having no embed support. |
| `GET /api/v1/repositories/lookup?repo=<raw>` (new; `SessionAuthGuard`, same visibility as the list route) | `repo` is a raw git remote URL or an absolute repo-root path, and is required. A missing value gives 400. Response: `200 {repoId: number \| null}`. | Yes, new route. An older server answers 404, and the extension falls back to `#/main`. |
| Every API route, under `AUTH_MODE=none` | New optional request header `X-LogHub-Identify-As: <email>`. It is honoured only for a localhost request that has no session, and only when an enabled user with that email exists. It authenticates that one request without writing a session. When the header is present but names no enabled user, the request stays unauthenticated, with no auto-identify fallback. Other modes, non-local requests and already authenticated requests ignore it. | Yes. Without the header, behaviour is unchanged. Other auth modes ignore it. |
| Every HTTP response | `Content-Security-Policy: frame-ancestors 'self' vscode-webview: vscode-file:` replaces `'none'`, in both places that set it. `X-Frame-Options: DENY` stays. | Yes. Websites still cannot frame the app. |

### DB

None.

### Other

| Item | Contract | Compatible |
|---|---|---|
| Web UI route `#/embed/live` | A bare page with no top nav or app shell: the Live tree, KPIs and details, with the Live modal's polling. It accepts the embed hash parameters (`embed`, `as`) and emits the `open` / `selection` messages, per the Architecture decisions. It gets a `ROUTE` / `ROUTE_ACCESS` entry (authenticated) and a screen-registry row. | Yes, new. An older SPA redirects the path to `/main`, and the extension never loads it there (capability check). |
| Embed hash parameters | `embed=vscode` and `as=<email>`, on any route. | Yes. They are new and ignored when absent. |
| Release kit `docker-compose.yml` | The app service gets `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}`. Postgres gets no limit. | Yes. Unset means no limit (PoC), so existing installs are unchanged. |
| Kit env vars `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` | Both are optional. When set, `install.sh` / `install.ps1` write them into a newly generated `.env`, on first install only. They never touch an existing `.env`. `.env.example` gets a commented `#LOGHUB_APP_MEM_LIMIT=` line. | Yes. Unset gives today's behaviour. |
| Extension manifest | Publisher and name: `<publisher>.artisyn-log-hub`. It adds a `logHub` View Container with the views `logHub.live` and `logHub.server`. | New. |
| Extension setting | `logHub.url` (string, default `http://localhost:5003`). It is used for detection only; a fresh install always uses 5003. | New. |
| Extension commands | `logHub.setEmail`, `logHub.status`, `logHub.install`, `logHub.update`, `logHub.stop`, `logHub.openPanel`, `logHub.openInBrowser`, `logHub.connectProject`, `logHub.upgradeHook`, `logHub.viewClaudeSessions`, `logHub.live.refresh`, `logHub.live.togglePause`. | New. |
| Extension global storage | `globalState` holds `logHub.email` and `logHub.latestRelease` (`{tag, checkedAt}`). `globalStorageUri` holds `kit.lock` (`{pid, startedAt}`). The extension stores no keys. | New. |
| Files the extension writes in a user's system | `<install>/backups/<old-version>-<timestamp>.dump`, only with Safe update. It writes no `.env` and no hook config (the installer writes those). | New. |
| Outbound calls | GitHub `releases/latest` (at most once per 24 h), kit downloads from `releases/latest/download/`, and GHCR pulls by the kit. | New, as the requirements allow. |
| CI: `release.yml` | A new job, `vscode-extension`, with `needs: publish`, so it runs only after the release is public. It is skipped for pre-release tags. It packages the `.vsix` with the release version and publishes it with `vsce` and `ovsx`. New secrets `VSCE_PAT` / `OVSX_PAT`; each publish is skipped with a warning when its secret is absent. | Yes. The other jobs are unchanged. |
| CI: `checks.yml` | Adds steps for the extension: `npm ci` in `vscode-extension/`, then its typecheck and its algorithm test. | Yes. Additive. |

## Test coverage plan

- **Algorithm (new; justified by a new algorithm doc).**
  - Doc: `docs/knowledgebase/algorithms/vscode-extension-decisions.md`.
  - Rows: `docs/algorithm-examples/vscode-extension-decisions.json`.
  - Test: `vscode-extension/src/__tests__/decisions.algo.test.ts`, run with `node --test`.
  - It covers: classifying the probe result, the managed check, update eligibility (semver versus
    `dev` / `local*`), the folder connection state (connected, other server, not connected, older
    hook), release-cache freshness, the free-space verdict, and the choice of the "View Claude
    Sessions" target.
- **API contract.**
  - New row for `GET /api/v1/repositories/lookup` in the repositories registry file.
  - The `/health/version` row in `server/test/contract/registry/f01-infra.ts` is extended with
    `capabilities`.
- **Scenario steps.**
  - `tests/scenarios/platform/s-plat-01.spec.ts` (headers): the response carries the new
    `frame-ancestors` value and still sends XFO DENY.
  - `tests/scenarios/auth/s-auth-07.spec.ts`, in its `none`-mode run:
    - a cookie-less request with `X-LogHub-Identify-As` for user B gets B's `/auth/me` and B's
      `GET /api/v1/repositories`, a normal `SessionAuthGuard` route;
    - an unknown email gets 401, with no auto-identify;
    - in another mode the header is ignored.
  - `tests/scenarios/view/s-otel-02.spec.ts`: `#/embed/live?embed=vscode` renders the tree and KPIs
    with no top nav, and shows "Nothing is live right now" when nothing is live.
  - The screen registry gets a row for the new route (tour-10).
- **Kit change.** No scenario runs the kit, so there is no automated test. The kit's
  `release-assets` algorithm test is unaffected, because the file list does not change. The
  implementing chunk verifies it by hand with the PoC's compose procedure, on a fresh install and
  on an existing install.
- **The extension's VS Code behaviour** is tested on the packaged `.vsix`, never only in the
  Extension Development Host. It is driven through VS Code's real UI with Playwright's
  `_electron.launch`, the way VS Code's own smoke tests are.
  - **Harness.**
    - A separate VS Code copy, downloaded with `@vscode/test-electron`'s
      `downloadAndUnzipVSCode`, gets its own `--user-data-dir` and `--extensions-dir` under
      `tmp/`. The developer's running VS Code is never touched.
    - The `.vsix` is installed with `--install-extension`, so the manifest, bundle and activation
      are tested as shipped.
    - The test profile sets `window.dialogStyle: "custom"`, so the modal confirmations (consent,
      Update, Stop) are DOM, not native OS dialogs. It also turns off workspace trust,
      auto-update and telemetry.
  - **What a run does.**
    - It clicks the Activity Bar container, both views and the command palette.
    - It fills the email form inside the webview, through the frame chain `iframe.webview` →
      `#active-frame` → the extension's page → the inner frame on the Log Hub origin.
    - It reads notifications, the view badge, the status bar item and the "Log Hub" Output
      channel, and takes a screenshot at each step.
    - It checks the side effects outside the UI:
      - `docker ps` / `docker inspect` (`mem_limit`, `RestartCount`, the removed image);
      - the install's `.env` and the backup file;
      - the fixture repo's hook config;
      - that a session from the connected repo reaches the server through the API.
  - **New scenario `tests/scenarios/vscode/s-vsc-01.spec.ts`.** This is a genuinely new feature
    that no existing scenario covers. It runs only the non-destructive flows, against the
    scenario stand through `logHub.url`:
    - FR-0;
    - detection (found, not managed, Update and Stop disabled);
    - the panel and the Live view as the FR-0 user;
    - the badge and the status bar;
    - Connect on a fixture repo, including a re-connect that keeps the key;
    - two windows (FR-9);
    - the "too old" and "Update Log Hub to see Live here" states against a server without
      `vscode-embed-1`.
  - **Install, update and stop are never run on a developer's host.** The kit's port 5003 and the
    `artisyn-log-hub` container name collide with any Log Hub already running there.
    - A manual skill, in the style of `big-prod-e2e-test`, runs these flows in an isolated Linux
      container with its own Docker daemon (dind), with VS Code under xvfb. Its flows:
      - "Docker is required" and "port in use by something else";
      - a fresh install (FR-3 / FR-3a);
      - a previous release updated with Safe update on and off (FR-6 / FR-6a), with a hook of the
        previous version still uploading afterwards;
      - image cleanup (FR-6b), the hook upgrade offer (FR-6c), Stop, and the cross-window lock.
    - This covers `install.sh`. The Windows path (`install.ps1`, run by the extension) gets no
      automated check: the owner verifies it by hand (owner's decision of 2026-12-22). That check
      includes chunk 1's `install.ps1` change.
  - **FR-10** is checked after the first release, by installing the extension from the
    Marketplace and Open VSX into a clean profile.

## Visual/UX notes

- The wireframes need these corrections:
  - Consent dialog: no "Change…" on the folder. Resources show `LOGHUB_WORKERS=2` and the 1 GiB
    app limit read-only. Add the Update confirmation with the one-way warning and the Safe update
    checkbox.
  - Live: no icon swap, because the container icon is static.
  - Sidebar: no "Other windows connected" section.
- The Live view's placeholders are exactly the requirements' strings. The offline veil greys out
  the last frame content and shows "offline since hh:mm".
- `/embed/live` uses the Live modal's layout without the Dialog chrome. It fills the webview
  width, and the tree sits above the details when the view is narrow.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Kit resource budget | 3 | Independent; release-template only |
| 2 | Server embed support | 6 | Independent of 1; contract rows and scenario steps ship with the change |
| 3 | Client embed mode and /embed/live | 6 | Builds on 2's hint header and capability; its scenario step ships with it |
| 4 | Extension skeleton, identity, detection and decisions | 6 | Package, health checks, algorithm doc; consumes 2's `/health/version` |
| 5 | Extension install, update and stop | 6 | Builds on 4; uses 1's env vars |
| 6 | Extension Connect and projects | 5 | Builds on 4; uses 2's lookup route |
| 7 | Extension panel and Live | 6 | Builds on 4–6; uses 3's route and messages |
| 8 | Publishing | 3 | Builds on 4's package |
| 9 | Docs | 3 | Last; covers 1–7 |

### Chunk 1 — Kit resource budget
An installer run with `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` produces an install with those values, and every other install is unchanged.
Where: `release-template/` (compose, `.env.example`, `install.sh`, `install.ps1`) and `docs/knowledgebase/release-pipeline.md`
- [ ] The app service has `mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}`, and Postgres has no limit, per External surface.
- [ ] Both installers write `LOGHUB_WORKERS` / `LOGHUB_APP_MEM_LIMIT` into a newly generated `.env` only when those vars are set. An existing `.env` is never touched. `.env.example` has a commented `#LOGHUB_APP_MEM_LIMIT=` line.
- [ ] Checked by hand with the PoC's compose procedure: a fresh install with `LOGHUB_APP_MEM_LIMIT=1g` reports 1073741824, an existing install re-run by the new kit reports 0, and an update that runs a post-upgrade backfill under `1g` ends with `RestartCount` 0 and `OOMKilled` false. The KB article describes both vars.

### Chunk 2 — Server embed support
The server can be framed by desktop VS Code, honours the Mode 1 identity hint, reports its embed capability, and maps a folder to a repository.
Where: `server/src/common/security-headers.ts`, the header middleware in `server/src/main.ts`, the auth module (new hint middleware, `AutoIdentifyGuard`), `server/src/health/`, the repositories controller, `server/test/contract/registry/`, `tests/scenarios/platform/s-plat-01.spec.ts`, `tests/scenarios/auth/s-auth-07.spec.ts`, `docs/knowledgebase/twins-and-cross-cutting-rules.md`
- [ ] Both header sources send `frame-ancestors 'self' vscode-webview: vscode-file:` from one shared constant, and `X-Frame-Options: DENY` is still sent. S-PLAT-01 asserts both.
- [ ] `X-LogHub-Identify-As` behaves exactly as External surface states, through a global middleware that runs before every guard: Mode `none`, localhost, no session, an existing enabled user, `session: false`. A header naming no enabled user leaves the request unauthenticated, and `AutoIdentifyGuard` does not auto-identify it. Without the header, behaviour is unchanged.
- [ ] S-AUTH-07 asserts the hint steps listed in the Test coverage plan, including a normal `SessionAuthGuard` data route. The twins article has rows for the header name and for the folder → raw repo value rule.
- [ ] `GET /health/version` returns `capabilities: ["vscode-embed-1"]`, and the f01 contract row covers it.
- [ ] `GET /api/v1/repositories/lookup?repo=` returns `{repoId}` using the ingest identity rule and the list route's visibility, per Architecture decisions. It has a contract registry row, and the router meta-test passes.
- [ ] Server lint, typecheck and algorithm tests pass.

### Chunk 3 — Client embed mode and /embed/live
The SPA, opened with the embed hash parameters, identifies as the hinted email and offers a bare Live page that talks to its parent frame.
Where: `client/src/` (boot / `main.tsx`, `app-routes.ts`, `viewer/live/`) and `tests/scenarios/tours/screen-registry.ts`
- [ ] With `embed=vscode&as=<email>` in the hash at boot, every same-origin `fetch` carries `X-LogHub-Identify-As` for the life of the page. Without them, nothing changes.
- [ ] `#/embed/live` renders the Live tree, KPIs and details from the Live modal's components without the Dialog, top nav or app shell. It shows "Nothing is live right now" when nothing is live. It has a `ROUTE` / `ROUTE_ACCESS` entry and a screen-registry row.
- [ ] The route lives in the existing repository-tabs lazy chunk, so the number of `import()` targets stays at 10.
- [ ] On `/embed/live`, internal link clicks post `open` and node selection posts `selection`, per the embed contract. They do not navigate inside the frame.
- [ ] In embed mode a 401 from `/auth/me` shows the "could not sign you in as <email>" message instead of the identify form, and "Edit email" and logout are hidden.
- [ ] S-OTEL-02 asserts that `#/embed/live?embed=vscode` renders without the top nav and shows the empty state. The touched scenarios pass on the dev stand. Client lint, typecheck and algorithm tests pass, and the client builds.

### Chunk 4 — Extension skeleton, identity, detection and decisions
An installable extension shows its Activity Bar container, asks for the email first, and reports the local Log Hub and Docker correctly.
Where: new `vscode-extension/` package, `.claude/repo_config/repo-health-checks.json`, the CLAUDE.md command table, `docs/knowledgebase/algorithms/`, `docs/algorithm-examples/`
- [ ] `vscode-extension/` builds with esbuild into `vscode-extension/out/` and packages into a `.vsix`. The manifest declares the container, the views, the setting and the commands per External surface.
- [ ] `decisions.ts` imports nothing from `vscode` and implements every decision listed in the Test coverage plan. Its algorithm doc and rows file exist, and `decisions.algo.test.ts` runs every row with `node --test`.
- [ ] `repo-health-checks.json` (static group), the CLAUDE.md table and `checks.yml` all list the extension's typecheck and algorithm-test commands, and both commands pass. The algorithm test runs `.ts` directly with `node --test` on Node 26.
- [ ] FR-0: the Local server & projects view shows the email form before anything else. The form is prefilled per Architecture decisions, the email is stored in `globalState`, and `logHub.setEmail` reopens it.
- [ ] FR-1 / FR-2: detection runs on activation, focus and actions, with no timer. The view shows found with version, not found, or port in use by something else, and it shows Docker or Compose present or missing. No install is offered while a Log Hub answers.
- [ ] The managed check per Architecture decisions decides whether Update and Stop are enabled. When they are disabled, the view shows the FR-5 note.

### Chunk 5 — Extension install, update and stop
Install, update and stop run through the kit with consent, safely, and with one runner across windows.
Where: `vscode-extension/src/` (`kit`, `state`, the server section of the Local server view)
- [ ] FR-3 / FR-3a / FR-4: Install shows the consent dialog with folder, port, containers, `AUTH_MODE=none`, `LOGHUB_WORKERS=2` and the 1 GiB limit. It does nothing on decline. Without Docker it shows only "Docker is required". After consent it runs the kit with the env vars from Architecture decisions and succeeds when `/health/version` answers.
- [ ] FR-5: Status shows the version and up/down state, and "latest version unknown" when the release check fails. Stop and Update ask for confirmation, naming every connected project.
- [ ] FR-6: when the 24 h-cached latest release is newer than the running version, an update banner and notification appear. Update runs the kit with the new `VERSION` and succeeds only when the new version answers.
- [ ] FR-6a: the update confirmation shows the one-way warning. With Safe update ticked, it runs the free-space check, the `pg_dump -Fc` backup (path and size shown), and deletes the backup after a healthy start or keeps it on failure. With Safe update unticked, no backup is made.
- [ ] FR-6b: after a successful update, the image named in `docker-compose.yml.prev` is removed only when it differs from the new image and no container uses it. No other image is touched.
- [ ] The kit lock serializes install and update across windows, per Architecture decisions. Script output goes to the "Log Hub" Output channel. A failure shows one notification with the last error line and "Show log", and never deletes the install folder.

### Chunk 6 — Extension Connect and projects
Every open workspace folder shows its connection state and can be connected or upgraded in one action.
Where: `vscode-extension/src/` (`connect`, the projects section of the Local server view)
- [ ] The view lists each open workspace folder as connected, older hook, not connected or points to another server (with its URL), using `decisions.ts`. Connect is disabled when no folder is open.
- [ ] FR-8: Connect follows the Architecture decisions flow. Without npx it shows "Node.js is required"; outside git it shows "needs a git repository"; switching from another server asks first. A first connect creates a `vscode-<folder>` key, and a re-connect passes no key, so the existing key is kept.
- [ ] The key is created through identify plus `POST /api/v1/api-keys`. Connect and Upgrade are unavailable in any auth mode other than `none`. The extension persists no key anywhere.
- [ ] FR-6c: after a server update, and whenever the view refreshes, a folder whose hook is older than `installer-version.json` gets an Upgrade action that runs the installer's `upgrade` in its git root.
- [ ] Installer output streams to the Output channel, and a non-zero exit shows the last error line and "Show log".

### Chunk 7 — Extension panel and Live
The panel and the Live view show the local web UI as the FR-0 user, and the badge and status bar reflect live activity.
Where: `vscode-extension/src/` (`views` panel and Live view, `live`)
- [ ] Before loading any frame, the host identifies with the FR-0 email. In an auth mode other than `none`, it loads no frame, and both views show the "use it in the browser" notice with Open in browser as the only action.
- [ ] FR-7: the panel frames `<url>/#/<path>?embed=vscode&as=<email>` with `frame-src` limited to the configured origin. "Open in browser" opens the same URL without the embed parameters. A server without `vscode-embed-1` gets the "too old" message with Update and Open in browser.
- [ ] FR-11 view: the Live view frames `#/embed/live`. It shows "No local Log Hub found" before an email is set or when nothing is detected. It shows "Update Log Hub to see Live here" without the capability. When the server stops answering, it greys out the last content under "offline since hh:mm".
- [ ] FR-11 badge: the host identifies with the FR-0 email, keeps the cookie in memory and re-identifies on a 401. It polls `/otel/live/status` every 10 s only while focused and a Mode 1 Log Hub is detected. When live it shows the view badge, tooltip and spinning status bar item; otherwise it shows none.
- [ ] Messages from the frame are accepted only from the configured origin. `open` opens that path in the panel, and `selection` updates the remembered node. View Claude Sessions opens the panel on the target chosen by `decisions.ts`: the selected node's repository, then the connected folder's repository from the lookup route, then `#/main`. A 404 from an older server falls back to `#/main`.
- [ ] S-VSC-01 (see Test coverage plan) installs the packaged `.vsix` into an isolated VS Code and drives it with Playwright: the panel and the Live view show the FR-0 user's data, and they recover after a server restart without user action. The dind manual skill covers install, update and stop.

### Chunk 8 — Publishing
Each release publishes the extension to both marketplaces when the tokens are configured.
Where: `.github/workflows/release.yml`, `vscode-extension/` package scripts, `docs/knowledgebase/release-pipeline.md`
- [ ] A `vscode-extension` job runs only after `publish` and is skipped for pre-release tags. It sets the extension version to the release version, packages the `.vsix`, and publishes it with `vsce` and `ovsx`.
- [ ] Each publish step is skipped with a visible warning when its secret (`VSCE_PAT` / `OVSX_PAT`) is missing, and the release does not fail because of that.
- [ ] The KB article describes the job, the secrets and the one-time setup of the publisher accounts.

### Chunk 9 — Docs
The extension is documented in the shipped help and the KB.
Where: `user-docs/` plus `nav.json`, `docs/knowledgebase/` (new `vscode-extension.md`, `index.md`, `authorization-and-authentificaiton.md`, `client-routing-and-layout.md`)
- [ ] A shipped `user-docs/` page explains what the extension does, the email step, install and update, Connect, the Live view and its Docker / Node.js needs. It is in `nav.json`, and any help-slug registry row exists.
- [ ] `docs/knowledgebase/vscode-extension.md` describes the modules, the embed contract, the managed check and the lock. It is listed in the KB index. The auth and routing articles describe the hint header and `/embed/live`.
- [ ] The full check set passes.

## Changes after implementation (owner, 2026-12-22)

Requested by the owner after the first run of the chunks; `requirements.md` FR-5 / FR-5a / FR-11
carry the wording. Implemented directly, not as chunks.

- **Blank Live frame.** The first report was a stand build without its `<script>` tag. The web UI
  now posts `{type: 'ready'}` after its first render (`main.tsx`), and `frame-host.ts` shows
  "Log Hub did not load in this view" with Retry / Open in browser when a new frame stays silent
  for 20 s. S-VSC-01 checks it with the proxy serving the page without scripts, and checks that the
  panel frame fills its view (`expectFrameFillsView`, screenshots attached).
- **FR-5a Try update.** `tryUpdatePlan` / `retagImage` in `decisions.ts` (rows `VX-T*`),
  detection of the container on the port in `detect.ts`, `Kit.tryUpdate()` with rollback, the
  **Try update…** button, command `logHub.tryUpdate` and the reason note. Manual flows F10–F12 in
  `vscode-dind-check`; S-VSC-01 checks the note on a non-Docker server.
- **Native Live tree.** The Live view is a `TreeView` (`views/live-tree.ts`) of the window's
  connected repositories (`windowLiveTree`, rows `VX-L*`); `views/live-view.ts` is gone. A click
  opens `#/embed/live?live=<key>&tree=0` in the panel; the client's `LiveWorkspace` got
  `hideTree`. The badge stays user-wide. S-VSC-01's Live steps were rewritten for the tree (a
  live session in a repository no window opens must stay out).
- **Light-theme full-screen review.** The panel's "Open in browser" strip above the page became
  the editor title button **Open this page in browser** (`logHub.panel.openInBrowser`, shown while
  the panel is active); a new frame is covered by "Loading Log Hub…" until it posts `ready`
  (instead of up to 20 s of white); going offline re-runs detection so the server view stops
  saying "Running", while the Live tree keeps its rows. S-VSC-01 checks all three.
- **Hands-on walkthrough fixes.** Connect waits for the Data Collection Notice (opens the panel on
  it, **Connect now** afterwards; S-VSC-01's owner starts without consent and the FR-8 step checks
  the gate); the too-old notice no longer offers Update… when no newer release exists
  (`tooOldAdvice`), and the server view's Update… is disabled then; the Live tree gained the
  no-email and "Connected. Sessions show up here…" notices; a one-time "Log Hub is installed" hint
  without an email; "1 agent" pluralised; the web Install tab shows a "connect with Connect in VS
  Code" hint in embed mode.
- **Native trees: Sessions and Servers** (owner feedback 2026-12-22). The webview "Local server &
  projects" became the native `logHub.server` tree "Servers" (`views/servers-tree.ts`, pure
  `localServerRow`; welcome content gated by `logHub.hasEmail`; actions via child rows and
  `view/item/context` menus; "Connect to another Log Hub…"). A new native `logHub.sessions` tree
  (`views/sessions-tree.ts`) lists every session of the window's repositories, grouped by branch /
  day / none with a filter, rows "<when> · <cost>" + first prompt + tooltip; a click opens the
  session with `panes=0` (`embedPanesHidden` in the client hides AppShell's left nav and the
  session list column). Live and Sessions share `frameNotice` and label repos by folder name.
  `webview/server-view.ts` and `webview/protocol.ts` are gone. S-VSC-01 drives the trees (helpers
  `viewPane` / `treeRow` / `contextMenu`) and gained a Sessions step.
- **FR-12 remote sign-in** (owner request 2026-12-22). Server: migration 0115 `api_keys.kind`
  (`hook` | `vscode`), `vscode-auth/` (`POST /api/v1/vscode/auth/code` with a stateless HMAC code
  bound to the PKCE challenge and a local redirect, public `POST token`, single use through the
  token name's nonce), `VscodeBearerMiddleware` (only `vscode` keys; a refused Bearer stops
  `AutoIdentifyGuard`), capability `vscode-remote-1`. Client: `#/vscode/authorize`
  (`VscodeAuthorizePage`), login returns with the query, embed `auth=bearer` token hand-over.
  Extension: `remote-auth.ts` (PKCE, loopback, paste fallback, SecretStorage, sign-out),
  `Detection.signedInAs` (token checked on every detection), Bearer in `LogHubSession`, "Log Hub at
  <host>" in Servers. Tests: contract rows in `f04-api-keys.ts` / `f01-infra.ts`, `@S-AUTH-07` step
  6, the `vscode.authorize` screen-registry row; the extension side was checked live against a
  remote Log Hub (no scenario stand on another host).
