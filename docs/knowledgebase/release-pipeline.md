---
type: reference
title: Release Pipeline
description: How a release is published - push to the release branch runs .github/workflows/release.yml, which computes the version from the root package.json line and the git tags, builds the multi-arch GHCR image, builds and scans the install kit, attests everything and publishes the GitHub Release, then publishes the VS Code extension to the Marketplace and Open VSX (secrets VSCE_PAT / OVSX_PAT, publisher setup); plus the install scripts, verification commands, the local test bundle and the owner rollout checklist
tags: [ci, release, github-actions, docker, ghcr, install]
generated: { by: "claude-code", at: "2026-12-22T12:00:00+04:00" }
---

# Release Pipeline

A release is a **multi-arch image on GHCR** (`ghcr.io/dataart/artisyn-log-hub`, `linux/amd64` +
`linux/arm64`) plus a **GitHub Release** whose assets are a pull-based install kit. Nothing is
built on the user's machine and no image file is downloaded: the installers fetch a compose file
that pins the image tag, and Docker pulls it.

| Piece | File |
|---|---|
| Release workflow | `.github/workflows/release.yml` (`name: release`) |
| Fast checks (also the PR gate) | `.github/workflows/checks.yml` (`name: checks`, jobs `fast-checks` and `db-state`) |
| Version and run state | `scripts/ci/release-version.js` — algorithm doc `algorithms/release-version.md` |
| Install kit and `SHA256SUMS` | `scripts/release-kit.js` — algorithm doc `algorithms/release-assets.md` |
| Release notes | `scripts/ci/release-notes.js` — same doc |
| VirusTotal scopes | `scripts/ci/virustotal-scan.js` (`scopeFor`) — same doc; see [CI Security Scans](ci-security-scans.md) |
| Kit templates | `release-template/` (`INSTALL.md` → `README.md`, `docker-compose.yml`, `.env.example`, `install.sh`, `install.ps1`) |
| Image build | repo-root `Dockerfile` (`ARG VERSION`, `ARG GIT_COMMIT` → `build-info.json`; `ARG GIT_BRANCH`, `ARG OFFICIAL_RELEASE` (+ `VERSION`) → `dist/build.origin.json`, which gates the admin new-release check; see [System Info & Cluster](system-info-and-cluster.md)) |

## Node.js version in CI

Every `actions/setup-node` step in `.github/workflows/` (`checks.yml`, `release.yml`,
`security-scans.yml`, `security-report.yml`, `virustotal.yml`) uses `node-version: 26`, the same
major line as the `Dockerfile` (`node:26.15.1-slim` build stages, `node:26.15.1-alpine3.24` runtime) and
`docker-dev/Dockerfile` (`ARG NODE_VERSION=26.15.1`). Checks and builds therefore run on the major
line the product runs on.

- CI pins only the major line, not the patch: `setup-node` resolves it to the latest 26.x on each
  run, so CI gets Node security patches without a manual bump. The exact patch is pinned in the
  two Dockerfiles, where the `node-runtime` scan checks it (see [CI Security Scans](ci-security-scans.md)).
- Dependabot does not bump `node-version`. On a move to the next LTS major, change all of these
  in one PR: every `node-version` in `.github/workflows/`, both Dockerfiles, `@types/node` and the
  Node.js row in `user-docs/third-party-components.md`.
- This is the Node that **builds and checks** Log Hub. The hook runs with the user's own `node`
  from PATH (`engines: >=22`, every current LTS line, see
  [Hook System Overview](hook-system-overview.md)), and the CI version does not cover that.

## Trigger

- Every **push to the `release` branch** starts a run (normally the merge of a `main` → `release`
  PR, which `protect-main-release` requires).
- **Run workflow** (`workflow_dispatch`, no inputs) re-runs the pipeline by hand, e.g. to finish a
  run that failed after its tag was created. The `plan` job refuses any ref other than
  `refs/heads/release`, so dispatching on another branch fails at once.
- Runs are serialised (`concurrency: release`, never cancelled): a second push waits for the first.
- `release.yml` is not a required check; `checks.yml` (jobs `fast-checks` and `db-state`) is, for PRs into `main`
  and `release` — see [Git Hooks and Secret Scanning](git-hooks.md).

## Version rules

- The root `package.json` `version` (`X.Y.Z`, starts at `1.0.0`) names the **release line `X.Y`**.
  Its `PATCH` field is ignored — nobody bumps it per release.
- The released version is computed from the **strict tags** (`^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`,
  peeled to their commit): `vX.Y.(highest PATCH on the line + 1)`, or `vX.Y.0` when the line has no
  tags yet. Non-strict `v*` tags (`v1.2`, `v1.2.3-rc1`, `v01.2.3`) are ignored everywhere.
- **Raising `MAJOR.MINOR`:** change the root `package.json` `version` to the new line (e.g.
  `1.0.0` → `1.1.0`) in a normal PR into `main`, then merge `main` into `release`. The first run
  on the new line releases `v1.1.0`. A line **lower** than the line of the highest existing tag is
  refused ("no going back"), so a stale `package.json` on `release` cannot release an old line.
- The version is baked into the image as `VERSION` and shown by the Admin → System **Build** tile,
  `GET /api/v1/admin/system` (`build.version`) and the public `GET /health/version`.

## Run states

The `plan` job runs `scripts/ci/release-version.js` (`planRun`), which checks these rules in
order and writes `mode`, `version`, `tag`, `line`, `previous_tag` to the job outputs. Every row is
table-tested in `algorithms/release-version.md`.

| # | Condition | Result |
|---|---|---|
| 1 | root `package.json` `version` is not `X.Y.Z` | `fail`: "root package.json version must be X.Y.Z, got …" |
| 2 | a strict tag points at HEAD and its release is `published` | `fail`: "nothing to release: vX.Y.Z is already published" |
| 3 | a strict tag points at HEAD (release `none` or `draft`) | `resume`, version = that tag (the highest one if several) |
| 4 | line `X.Y` is lower than the line of the highest strict tag | `fail`: "version line X.Y is lower than vA.B.C — no going back" |
| 5 | the computed tag already exists on another commit | `fail`, nothing is overwritten |
| 6 | otherwise | `full` |

- `previous_tag` is the highest strict tag lower than the version, or empty; it starts the commit
  list of the release notes.
- The release state comes from `gh release view <tag> --json isDraft` (non-zero exit = `none`).
  The job has `contents: write` only so its token can see drafts.
- `resume` skips `build` and `manifest` and reuses the staging image `IMAGE:sha-<commit>` the
  failed run already pushed. Finish a failed release with **Run workflow** on `release` or by
  re-running the failed run — no new commit is needed.

## Full-run order

`plan` → `checks` → `build` (amd64 + arm64) → `manifest` → `kit` → `vt-scan` → `publish` →
`vscode-extension`.

| Job | Does |
|---|---|
| `plan` | Run state and version (above). |
| `checks` | Calls `checks.yml`: client/server/tests typechecks, client/server/hook algorithm tests, build-script tests, and `db-state` (`npm run db:state -- --check` on a Postgres service: `docs/knowledgebase/db_state.sql` matches the migrations). A release is never built from a commit that fails them. |
| `build` | Full mode only. One native runner per arch (`ubuntu-24.04`, `ubuntu-24.04-arm`; pinned, not `ubuntu-latest`), `docker/build-push-action` with `VERSION=<version>`, `GIT_COMMIT=<sha>`, `GIT_BRANCH=<github.ref_name>`, `OFFICIAL_RELEASE=true` (the only build that marks an image as an official release), `provenance: mode=max`, `sbom: true`, pushed **by digest only** (no tag). |
| `manifest` | Full mode only. Joins both digests into the staging index `IMAGE:sha-<commit>`. |
| `kit` | Secret-free: `npm ci --prefix hook --ignore-scripts` (the hook's locked esbuild and parser packages, for the source-maps zip — the job is no longer built-ins only), then the VS Code extension: `npm ci`, `node scripts/build.mjs --production` and `@vscode/vsce package` in `vscode-extension/` into `$RUNNER_TEMP/vsix/extension.vsix`; then `node scripts/release-kit.js --version <version> --commit <sha> --out … --vsix <that file>`, which names it `artisyn-log-hub-vscode-<extension version>.vsix`; uploaded as artifact `release-kit` (the `.vsix` is in it). |
| `vt-scan` | VirusTotal on the zip, the `.vsix`, `install.sh`, `install.ps1` (scopes `release-zip`, `release-vsix`, `install-sh`, `install-ps1`). Report-only: no `VIRUS_TOTAL_KEY` → `skipped` rows; a failure or the 40 min timeout never blocks `publish`. |
| `publish` | Runs when `plan`, `checks` and `kit` succeeded and either the mode is `resume` or `manifest` succeeded. Steps below. |
| `vscode-extension` | Runs only when `publish` succeeded, never for a pre-release version, and only when the repository variable `VSCODE_MARKETPLACE` is `publish` (shadow by default). Publishes the kit's `.vsix` to the marketplaces — see [VS Code extension publishing](#vs-code-extension-publishing). |

`publish` steps:

1. Checkout, setup-node, setup-buildx, login to GHCR.
2. Resolve the digest of `IMAGE:sha-<commit>`; a missing index fails with
   "staging image :sha-<sha> not found".
3. Attest the image (`actions/attest-build-provenance`, pushed to the registry).
4. Full mode only: create the tag `vX.Y.Z` through the REST API (`gh api …/git/refs`). An existing
   tag must already point at this commit. No checkout ever holds a write credential.
5. Download `release-kit` and `vt-rows` (the latter may be missing).
6. Render the notes and `CHANGES.md` with `scripts/ci/release-notes.js`: the notes open with
   "What's new" (the `docs/changelog/` entries added in `<previous_tag>..<sha>`), then the commit
   list of that range folded into `<details>`, then "Security scan"; `CHANGES.md` holds the same
   entries as a file. Then attest every kit file and `CHANGES.md`.
7. Create the **draft** release (`gh release create --draft --verify-tag`), or upload the assets
   with `--clobber` and replace the notes on an existing draft.
8. Tag the image `X.Y.Z`, `X.Y` and `latest` from the staging digest.
9. Publish the release: `gh release edit <tag> --draft=false --latest`.

A run that stops after step 4 leaves a tag (and at most a draft) on the commit; the next run on
the same commit finishes it in `resume` mode. A run that stops before the tag exists leaves no tag
or release (at most a staging image), and the next run is a `full` run that computes the same
version again.

## VS Code extension publishing

The `vscode-extension` job publishes `vscode-extension/` (Marketplace id `tsyplakov-labs.artisyn-log-hub`)
to the **VS Code Marketplace** and **Open VSX** (which VSCodium, Cursor and other forks use).

- **Shadow by default.** The job runs only when the repository variable `VSCODE_MARKETPLACE`
  (Settings → Secrets and variables → Actions → Variables) is `publish`. Unset, a release still
  builds, scans, attests and attaches the `.vsix`, but nothing reaches the marketplaces — the
  extension can ship as an unannounced release asset first and be listed later by setting the
  variable and re-running the job (or the next release).
- **When.** `needs: [plan, publish]` and `publish` must have succeeded. A marketplace publish
  cannot be taken back, so it never runs before the GitHub Release is public. It is skipped when the
  version contains `-` (a semver pre-release), because the Marketplace takes no pre-release versions.
  A step also refuses anything that is not a strict `X.Y.Z`. The pipeline itself only produces
  strict versions, so this is a guard.
- **Version.** The extension has its **own semver**, the committed `vscode-extension/package.json`
  `version` (started at `0.0.1`), independent of the Log Hub version; bump it with every extension
  change that ships. `release-kit.js` reads it to name the asset, the publish job reads it for the
  X.Y.Z guard. A release that did not bump it publishes the same version again, which
  `--skip-duplicate` turns into a no-op. Compatibility with servers is not by version but by the
  VS Code API version — [vscode-extension-api-contract](vscode-extension-api-contract.md).
- **Package.** In the `kit` job, before the kit: `npm ci --ignore-scripts` in `vscode-extension/`,
  `node scripts/build.mjs --production`, then `@vscode/vsce package --no-dependencies` into
  `extension.vsix`, which `release-kit.js --vsix` copies into the kit as
  `artisyn-log-hub-vscode-<extension version>.vsix`. So the
  `.vsix` is a **release asset** (listed in `SHA256SUMS`, attested with the kit, scanned by
  `vt-scan`): an offline install takes it from the release page (Extensions → Install from
  VSIX…). While the extension is unannounced it has no row in the kit README's "Release files"
  table and no page in the user docs (`user-docs/vscode-extension.md` is kept out of `nav.json`). The `vscode-extension` job downloads the
  `release-kit` artifact and publishes that same file, so the marketplaces and the release carry the
  same bytes.
- **Publish.** `@vscode/vsce publish --packagePath <vsix> --skip-duplicate` (token `VSCE_PAT`) and
  `ovsx publish --packagePath <vsix> --skip-duplicate` (token `OVSX_PAT`). Both tools run through
  `npx` at versions pinned in the job's env (`VSCE_VERSION`, `OVSX_VERSION`), so they are not
  dependencies. Bump those by hand. `--skip-duplicate` makes a re-run of an already published
  version a no-op.
- **Missing secret.** Each target is gated on its own secret. A missing one skips that publish step
  with a `::warning::` annotation and a line in the job summary ("VS Code Marketplace publish
  skipped: VSCE_PAT not set"). The job still succeeds and the release is unaffected. The `.vsix` is
  a release asset either way, so packaging is exercised on every release.
- **Failure.** A failing publish (bad or expired token, wrong publisher) fails only this job. The
  release is already public. Fix the token and re-run the failed job.

Secrets (repository → Settings → Secrets and variables → Actions), both optional:

| Secret | Used by | What it is |
|---|---|---|
| `VSCE_PAT` | `vsce publish` | Azure DevOps personal access token, organization **All accessible organizations**, scope **Marketplace → Manage** |
| `OVSX_PAT` | `ovsx publish` | Open VSX access token (open-vsx.org → Settings → Access Tokens) |

One-time setup of the publisher accounts (owner, see the rollout checklist below):

1. **VS Code Marketplace.** Sign in at `marketplace.visualstudio.com/manage` with a Microsoft
   account and create the publisher with ID **`tsyplakov-labs`** (display name "Tsyplakov Labs"; the `publisher` field of
   `vscode-extension/package.json`; changing either one later breaks the extension's identity).
   In Azure DevOps (`dev.azure.com`, same account) create a personal access token with
   organization "All accessible organizations" and scope Marketplace → Manage. Save it as `VSCE_PAT`.
   Tokens expire (at most one year), so note the date and renew it before then.
2. **Open VSX.** Sign in at `open-vsx.org` with GitHub, link an Eclipse account and sign the
   Eclipse Foundation Open VSX Publisher Agreement in the profile. Create the namespace once
   (`npx ovsx create-namespace tsyplakov-labs -p <token>`), create an access token and save it as
   `OVSX_PAT`. Optionally claim namespace ownership (an issue in `EclipseFdn/open-vsx.org`) so
   the extension shows as verified.
3. Set the repository variable `VSCODE_MARKETPLACE` to `publish`, run a release, or re-run the
   `vscode-extension` job of the last release, and check both listings show the extension version.
4. Before the first listing the package needs: a `README.md` with screenshots (absolute `https`
   image URLs), `homepage` / `bugs` and a `CHANGELOG.md`; add the kit README row and the
   user-docs page back to `nav.json` in the same change. Already there: the PNG `icon`
   (`media/icon.png`, 256×256, rendered from `media/icon.svg` — the Marketplace refuses SVG),
   `galleryBanner`, `repository` and `LICENSE`.

## GHCR tags

| Tag | Set by | Meaning |
|---|---|---|
| `sha-<commit>` | `manifest` | staging index of one release commit; reused by `resume` |
| `X.Y.Z` | `publish` step 8 | the release; pinned by the kit's `docker-compose.yml` |
| `X.Y` | `publish` step 8 | newest patch of a line |
| `latest` | `publish` step 8 | newest release |
| `local`, `local-<stamp>` | local builds only, never pushed | `scripts/local-loghub.js`, `npm run local-release-bundle` (the big-prod-e2e-test stand uses its own local `artisyn-log-hub:big-test-<stamp>`) |

The image name is hardcoded lowercase in the workflow, the scripts and the installers — it is never
derived from `github.repository`.

## Install kit

Assets of each GitHub Release (built by `scripts/release-kit.js` from `release-template/`):

| Asset | Source |
|---|---|
| `README.md` | `INSTALL.md`, `{{VERSION}}` / `{{GIT_COMMIT}}` filled |
| `docker-compose.yml` | template with `image: ghcr.io/dataart/artisyn-log-hub:{{VERSION}}` filled |
| `env.example` | `.env.example` unchanged — GitHub renames assets whose names start with `.`; the installers save it as `.env.example` |
| `install.sh` | unchanged (POSIX `sh`, LF via `.gitattributes`) |
| `install.ps1` | unchanged (Windows PowerShell 5.1 and pwsh 7) |
| `artisyn-log-hub-<version>.zip` | the five files above under one folder `artisyn-log-hub/`, with `.env.example` named with the dot |
| `log-hub-hook-<hook version>-sourcemaps.zip` | the hook's source maps (hook `5.2.0`+): a fresh hook build (`buildSourceMapsZip`, the same deterministic build the image ships), one `.js.map` per shipped `.js` (the 11 thin entries and `core.js`) at the zip root, so it unpacks next to the installed plugin's `scripts/`; `sources` rewritten to repo-relative paths (`hook/.claude/telemetry_tool/…`, `packages/…`, `hook/node_modules/…`). Name from `sourceMapsZipName()` in `scripts/hook-release-names.js`, shared with the README the plugin ships. Attested with the kit; excluded from VirusTotal (JSON maps only, no executable content) |
| `SHA256SUMS` | `<sha256>  <name>` for both zips and every loose file, sorted by name |
| `CHANGES.md` | "What's new": every `docs/changelog/` entry added since the previous release tag, newest first (all entries on the first release). Written by the `publish` job, attested, but not in `SHA256SUMS` |

The same entries are the "What's new" section at the top of the release notes. So every change
that should show up in a release needs its `docs/changelog/` entry (the `changelog` skill) before
it reaches `release`. An entry edited after a release is not repeated in the next release; only
newly added files count.

`release-template/LOCAL-BUNDLE.md` belongs to the local test bundle and is never shipped.

**Auditing the minified hook** (hook `5.2.0`+; the hook ships minified thin entries plus one
`core.js`, see [hook-system-overview.md](hook-system-overview.md) → "Design rules"). The audit path
a user or security team follows, also printed for the exact hook version in the plugin's own
`README.md` ("The scripts are minified — how to audit them", filled at pack time from
`LOGHUB_RELEASE_VERSION`, i.e. the Docker `VERSION` arg):

1. **Sources at the tag build to these files.** Check out `vX.Y.Z` of this repository, run
   `npm ci --ignore-scripts && npm run build` in `hook/` and compare `hook/build/*.js` with the
   installed `scripts/*.js` — the minified output is byte-identical whatever the working directory.
2. **Maps from the release.** `log-hub-hook-<hook version>-sourcemaps.zip` of that release maps
   every shipped line back to those sources; the README gives one `curl` + `tar` command for
   Windows and one for Linux / macOS that unpacks it next to `scripts/` (each shipped `.js` keeps its
   `//# sourceMappingURL=` line, so a debugger or stack trace picks the map up).
3. **Licence files.** Each third-party package's licence ships next to the grammars as
   `scripts/wasm/<package>.LICENSE` (`user-docs/third-party-components.md`).

**Offline first.** The source maps are only for audit and readable stack traces. They are never in
the plugin tarball, the image or the dogfooded copy, and the hook, its README and its docs never
need them or the network to work; the release link is an extra.

### Install scripts

```sh
curl -fsSL https://github.com/DataArt/artisyn-log-hub/releases/latest/download/install.sh | sh
```

```powershell
irm https://github.com/DataArt/artisyn-log-hub/releases/latest/download/install.ps1 | iex
```

Both do the same steps, install and upgrade alike: check Docker, Compose and the daemon;
download `docker-compose.yml` and `env.example` of `VERSION` (`latest` by default, `X.Y.Z` or
`vX.Y.Z`); refuse a downgrade unless `FORCE=1` (migrations are forward-only; the check is skipped
when the installed compose file has no `X.Y.Z` tag, e.g. an old zip bundle or `local`); keep the
previous compose file as `docker-compose.yml.prev`; generate `.env` with random
`POSTGRES_PASSWORD` / `SESSION_SECRET` and `NODE_ENV=production` on the first install only;
`docker compose pull` (restoring the previous compose file on failure) and `docker compose up -d`;
with `AUTH_MODE=none` in `.env`, the Mode 1 self-check: poll
`http://127.0.0.1:5003/api/v1/auth/local-check` (no proxy, up to 180 s while the app starts; 404 =
an image without the route, skipped), and on `local: false` with a private IPv4 `peer` add it to
`AUTH_NONE_TRUSTED_PEERS` in `.env` (extend the active line or append one — the only edit ever made
to an existing `.env`), `docker compose up -d --force-recreate app` and probe again; it only ever
prints a warning, never fails the install (why: Rancher Desktop delivers host traffic from
`192.168.127.1`, see [local-request-detection](algorithms/local-request-detection.md) part C);
print the install dir and the URL
(`PUBLIC_BASE_URL` or `http://localhost:5003`). The install dir is `INSTALL_DIR`, default
`$HOME/artisyn-log-hub` / `%USERPROFILE%\artisyn-log-hub`. The user-facing guide is
`release-template/INSTALL.md`.

**Resource budget (`LOGHUB_WORKERS`, `LOGHUB_APP_MEM_LIMIT`).** Both are optional installer env vars
(the VS Code extension sets `LOGHUB_WORKERS=2` and `LOGHUB_APP_MEM_LIMIT=1g` on a fresh install).
The installers check them before downloading anything (`LOGHUB_WORKERS` 1-15,
`LOGHUB_APP_MEM_LIMIT` a Docker size such as `1g`, `512m` or `1073741824`; anything else stops the
run) and append the set ones to a **newly generated** `.env` only, so an existing `.env` is never
touched (a note says so when they were passed). `LOGHUB_WORKERS` is read by the server
([worker-count](algorithms/worker-count.md)). `LOGHUB_APP_MEM_LIMIT` feeds the app service's
`mem_limit: ${LOGHUB_APP_MEM_LIMIT:-0}` in `docker-compose.yml`; unset or `0` means no limit (PoC
`docs/pocs/2026-12-19-2034-webview-frame-cookies/`, Docker 29 / Compose v5), so installs made
before this key existed keep running without a limit. Postgres is never capped. Compose reads an
interpolation variable from the calling shell before `.env`, so both installers clear
`LOGHUB_APP_MEM_LIMIT` from their own environment while running `docker compose` (`install.ps1`
restores it afterwards for an `irm | iex` caller): the install's `.env` alone decides the limit.
Hand check (2026-12-22, release-template installer against local kit files): a fresh install with
`LOGHUB_APP_MEM_LIMIT=1g` gives `HostConfig.Memory` 1073741824, an existing old-kit `.env` re-run
with the var in the shell gives 0 and an unchanged `.env`, and an update under `1g` that runs the
migrations and the startup backfills ends with `RestartCount` 0 and `OOMKilled` false.

## Verification commands

The notes of every release end with a "Security scan" section: the image digest, a
`File | SHA-256 | VirusTotal` table and these commands.

```sh
sha256sum -c SHA256SUMS --ignore-missing
gh attestation verify <file> -R DataArt/artisyn-log-hub
gh attestation verify oci://ghcr.io/dataart/artisyn-log-hub:<version> -R DataArt/artisyn-log-hub
```

This is the release-verification part (FR-32 / FR-33) of the `2026-10-23-ci-cd-scans` task. To
check a published image's baked-in version: `GET /health/version` → `{version, gitCommit}`.

On the first draft after a change to the kit, check that the `env.example` asset kept its name.

## Local test bundle

`npm run local-release-bundle` (`scripts/local-release-bundle.js`) builds an offline bundle —
**not a published release** — to hand the current working tree, uncommitted changes included, to a
colleague for a manual test.

- One folder plus `.zip` per architecture under `release/` (gitignored): the image exported as a
  tar, `docker-compose.yml` filled with `VERSION=local-<stamp>`, a ready `.env`, `.env.example`
  and `INSTALL.md` rendered from `release-template/LOCAL-BUNDLE.md` (how to load the image tar and start it).
- Image tag `ghcr.io/dataart/artisyn-log-hub:local-<stamp>`, built from `.` with
  `GIT_COMMIT=<HEAD>`, suffixed `-dirty` when the working tree has changes.
- `BUNDLE_ARCHS=amd64` limits the architectures; `BUNDLE_STAMP=YYYYMMDD-HHMMSS` reuses a stamp.
- It shares `gitCommit`, `hostArch`, `applyPlaceholders` and `generateReleaseEnv` with
  `scripts/release-kit.js`, and never touches GHCR or GitHub Releases.

`scripts/local-loghub.js` (the developer's own local install) builds the same Dockerfile with
`VERSION=local` and the tag `ghcr.io/dataart/artisyn-log-hub:local`.

## Owner rollout checklist

Settings, not files — do these once:

1. After the first PR run of `checks.yml`, add the status checks `fast-checks` and `db-state` to the
   `protect-main-release` ruleset next to `scan`.
2. After the first release push, make the GHCR package `artisyn-log-hub` public and link it to the
   repository. Public is greyed out ("disabled by organization administrators") until an org owner
   ticks **Public** under Organization settings → Packages → Package creation.
3. Enable immutable releases in the repository settings.
4. Set Actions → "Require approval for all outside collaborators" (first-time and outside
   contributors).
5. Create the VS Code Marketplace publisher `tsyplakov-labs` (done) and the Open VSX namespace `tsyplakov-labs`, and add
   the secrets `VSCE_PAT` / `OVSX_PAT` (steps in
   [VS Code extension publishing](#vs-code-extension-publishing)). Until then every release logs
   "publish skipped" warnings and publishes no extension.
