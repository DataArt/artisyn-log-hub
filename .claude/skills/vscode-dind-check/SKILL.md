---
name: vscode-dind-check
description: "Manual check of the Log Hub VS Code extension's install, update and stop flows, only when the user explicitly invokes /vscode-dind-check. Runs the packaged .vsix in a disposable Linux container with its own Docker daemon (Docker-in-Docker) and VS Code under xvfb, so the kit's port 5003 and the artisyn-log-hub container never collide with a Log Hub on the host. Covers Docker is required, port in use by something else, fresh install (FR-3 / FR-3a), update from the previous release with and without Safe update (FR-6 / FR-6a) with a previous-version hook still uploading, image cleanup (FR-6b), the hook upgrade offer (FR-6c), Try update of a hand-made Compose install with its rollback (FR-5a), Stop and the cross-window kit lock. Takes 30-60 min and downloads release images."
argument-hint: "[--keep]"
---

# VS Code extension — install / update / stop check (Docker-in-Docker)

Arguments: `$ARGUMENTS` (optional: `--keep` leaves the container running at the end).

S-VSC-01 (`tests/scenarios/vscode/s-vsc-01.spec.ts`) covers the extension's non-destructive flows
on every scenario run. Install, update and stop are **never** run on a developer's host: the kit
publishes port 5003 and names its container `artisyn-log-hub`, which collide with any Log Hub
already running there. This skill runs them in an isolated container instead. It is manual: you
drive each flow, check the outcome and write the report. The Windows path (`install.ps1`, run by
the extension on Windows) is not covered here; the owner checks it by hand.

Background: `docs/tasks/todo/2026-12-19-vscode-extension/impl-plan.md` → «Test coverage plan»
(or the archived copy under `docs/tasks/done/`), and the harness `tests/scenarios/helpers/vscode.ts`
(frame chain, command palette, the test profile settings).

## Rules

- Everything lives in **one** container named `loghub-vsc-dind-<stamp>` with the label
  `artisyn.manual=vscode-dind`. Its inner Docker daemon runs the kit; nothing is published to the
  host. `docker ps -a --filter label=artisyn.manual=vscode-dind` lists leftovers.
- The run dir is `tmp/vscode-dind/<stamp>/` inside the repo (gitignored), bind-mounted at `/work`.
  Never write outside it; never delete anything outside the repo (CLAUDE.md). Removing the
  container at the end is fine — you created it.
- No Python. Scripts you need are Node `.mjs` files written into the run dir with the Write tool.
- Do not touch the host's own Log Hub, `~/artisyn-log-hub` or the host Docker's containers other
  than the one you started.

## P0 — preflight (host)

1. `docker info` works. Otherwise stop: report "Docker is not available" (exit as blocked).
2. Build the `.vsix`: `npm run package` in `vscode-extension/` → `vscode-extension/artisyn-log-hub.vsix`.
   Copy it into the run dir.
3. Note the latest release (`gh release view --json tagName`) and the one before it
   (`gh release list --limit 2`): the update flow installs the previous one first.

## P1 — the container

```sh
docker run -d --privileged --name loghub-vsc-dind-<stamp> --label artisyn.manual=vscode-dind \
  -v "<repo>/tmp/vscode-dind/<stamp>:/work" debian:bookworm sleep infinity
```

Inside it (`docker exec -it … bash`), as root:

- `apt-get update && apt-get install -y curl ca-certificates git xvfb xauth libnss3 libgtk-3-0 libxss1 libasound2 libgbm1 libsecret-1-0 libxkbfile1`
- Docker Engine + Compose v2: `curl -fsSL https://get.docker.com | sh`; start the daemon with
  `dockerd > /work/dockerd.log 2>&1 &` and wait for `docker info`. **Do not start it yet for the
  "Docker is required" flow (F1).**
- Node.js 24 (`curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && apt-get install -y nodejs`).
- In `/work/harness`: `npm init -y && npm i playwright-core @vscode/test-electron`. Download VS Code
  with `downloadAndUnzipVSCode({ version: 'stable', cachePath: '/work/vscode' })`, install the
  `.vsix` with the CLI (`--user-data-dir=/work/profile --extensions-dir=/work/ext --install-extension`)
  and write `/work/profile/User/settings.json` with the same test profile as
  `tests/scenarios/helpers/vscode.ts` (`window.dialogStyle: custom`, no workspace trust, no updates,
  no telemetry).
- Drive VS Code with a small Node script per flow: `xvfb-run -a node /work/harness/<flow>.mjs`,
  using `_electron.launch` from `playwright-core` and the same frame / command-palette approach as
  the harness (the panel: `iframe.webview` → `#active-frame` → `body[data-loghub-view=panel]`;
  Live, Sessions and Servers are native trees — a `.pane` by its title, rows whose `aria-label`
  holds label, state and details; the title bar's Command Center for commands). Take a screenshot into `/work/shots/` at every step.

## Flows and pass criteria

Record PASS / FAIL with the evidence (screenshot, command output) for each.

| # | Flow | Pass when |
|---|------|-----------|
| F1 | Docker is required | Daemon not running: the Servers tree's Log Hub step is a warning with the info row "Docker with Compose v2 is required"; no "Install Log Hub…" row; no guidance beyond that. |
| F2 | Port in use by something else | Start a plain HTTP server on 5003 (`node -e "require('http').createServer((q,s)=>s.end('hi')).listen(5003)"`): the Log Hub step says port 5003 is used by something else, no "Install Log Hub…" row. Stop it afterwards. |
| F3 | Fresh install (FR-3 / FR-3a) | Install shows the consent dialog (folder `~/artisyn-log-hub`, port 5003, containers, `AUTH_MODE=none`, `LOGHUB_WORKERS=2`, 1 GiB); Cancel changes nothing; after consent the "Log Hub" Output channel streams the kit; the Log Hub step turns "Log Hub is running · version X". `~/artisyn-log-hub/.env` has `LOGHUB_WORKERS=2` and `LOGHUB_APP_MEM_LIMIT=1g`; `docker inspect artisyn-log-hub --format '{{.HostConfig.Memory}}'` is `1073741824`. The install is managed (Update… and Stop… in the Log Hub step's context menu). |
| F4 | Kit lock across windows | Start a second VS Code window (second `_electron.launch` on the same profile is refused — use a second profile with the same extension) while F3 or F5 runs: it shows "An install/update is already running in another window." and offers no Install / Update. `kit.lock` is under the extension's global storage and disappears afterwards. |
| F5 | Update with Safe update **off** (FR-6) | First install the **previous** release (F3 with `VERSION=<previous tag>` through the kit directly, or the extension against a cache that says the previous one is latest), connect a fixture git repo with it (Connect), run one hook upload. Then the banner and notification offer the latest; the confirmation shows the one-way warning and names the connected project; with Safe update unticked no file appears under `~/artisyn-log-hub/backups/`; the new version answers `/health/version`; `RestartCount` 0 and `OOMKilled` false. The hook of the previous version still uploads afterwards (a session appears). |
| F6 | Update with Safe update **on** (FR-6a) | Repeat F5 from the previous release with Safe update ticked: free space is checked, a `<old>-<ts>.dump` is written (path and size shown) and deleted after a healthy start. Make one run fail on purpose (e.g. stop the inner daemon mid-update) and check the dump is kept and its path shown, and the install folder is not deleted. |
| F7 | Image cleanup (FR-6b) | After F5 / F6: the image named in `docker-compose.yml.prev` is gone from `docker images` when no container uses it; no other image was removed. |
| F8 | Hook upgrade offer (FR-6c) | After the update the fixture repo whose hook is older than `installer-version.json` shows "older hook" with an "Upgrade hook to X" row, and a notification names it; Upgrade runs the installer's `upgrade` in the git root and the row turns "connected". |
| F9 | Stop (FR-5) | Stop asks for confirmation naming every connected project; after it the containers are stopped (`docker ps` shows no `artisyn-log-hub`), "Local server" says "not found", the Live tree shows "No local Log Hub found" or "Offline since hh:mm", and no badge. |
| F10 | Try update of a hand-made Compose install (FR-5a) | With no managed install, start the **previous** release from your own folder (e.g. `/srv/lh` with a copy of the kit's `docker-compose.yml` where the app's `image:` names `ghcr.io/dataart/artisyn-log-hub:<previous>`, a `db` service and a `# pinned` comment on that line). The Log Hub step has the info row "Installed outside VS Code · Try update works" and a "Try update to X…" row; its context menu has no Stop…. Try update's confirmation names the file and the `app` service and offers Safe update. After it, `diff /srv/lh/docker-compose.yml.vscode-prev /srv/lh/docker-compose.yml` shows only the tag changed (comment kept); the new version answers `/health/version`; `.env` and the `db` container are untouched (same container id); the previous image is removed when unused. |
| F11 | Try update rollback (FR-5a) | Repeat F10 with the latest release's tag made unpullable (e.g. block `ghcr.io` in the inner daemon, or point the line at a mirror that lacks the tag): the update fails with one notification naming the pull error; the compose file is back to the previous tag; the previous version answers again; a Safe update backup, if made, is kept. |
| F12 | No Try update where it cannot help (FR-5a) | (a) Start the app with plain `docker run -p 5003:3000 …` (no Compose): the note ends with "was not started with Docker Compose" and there is no Try update. (b) A Compose file whose `image:` is `${LOGHUB_IMAGE}`: the note ends with "does not name the Log Hub image on exactly one line". |

## Report and teardown

Write `tmp/vscode-dind/<stamp>/report.md` (gitignored) with the table above filled in and the
screenshots' paths, and relay a one-line PASS / FAIL per flow to the user. Then, unless `--keep`:
`docker rm -f loghub-vsc-dind-<stamp>` (only that container). Leave `tmp/vscode-dind/<stamp>/` for
the user to inspect and delete.
