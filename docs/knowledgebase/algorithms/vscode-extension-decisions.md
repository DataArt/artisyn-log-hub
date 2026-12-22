---
type: "Algorithm"
title: "VS Code extension decisions"
description: "The pure decisions of the Log Hub VS Code extension: probe classification and the server's VS Code API version, the managed check, which server actions are offered, whether a Log Hub it did not install can be tried for an update and how its image line is retagged, update eligibility, release-cache freshness, the Safe update free-space verdict, a folder's connection state, the window's Live tree, the View Claude Sessions target and the FR-0 email prefill."
tags: [algorithm, vscode-extension, detection, update]
generated: { by: "claude-code", at: "2026-12-22T19:30:00+04:00" }
reviewed: no
reviewer: none
---

# VS Code extension decisions

## Purpose

The extension decides from a few probes what to tell the user about the local Log Hub and which
actions to offer: install only where nothing answers, Update and Stop only for an install it
manages, Try update only where one literal Compose image line can be changed, an update only for a
newer strict release, which folders are connected, and which live nodes belong to this window. A
wrong decision installs a second copy, rewrites a server setup it does not understand, or
misreports a project.

## Code

- Implementation: `vscode-extension/src/decisions.ts` (`classifyProbe`, `serverApiVersion`, `isManaged`,
  `serverActions`, `tryUpdatePlan`, `retagImage`, `updateAvailability`, `isReleaseCacheFresh`,
  `freeSpaceVerdict`, `folderConnection`, `windowLiveTree`, `viewSessionsTarget`, `emailPrefill`). It imports nothing, so the host
  modules (`detect.ts`, the views) feed it plain data.
- Twins: the folder → `serverUrl` merge follows the hook's own config merge (local file wins,
  `hook/.claude/telemetry_tool/env-context.js`); the strict-semver comparison matches the server's
  `compareSemver` / `isValidSemver` (`server/src/common/semver.ts`). Neither is table-tested here.
- Test: `vscode-extension/src/__tests__/decisions.algo.test.ts` (`npm test` in `vscode-extension/`).

## Input and output

Every row is `{fn, args}`: `fn` names the function, `args` is its argument (for
`isReleaseCacheFresh`: `{cache, now}`; for `retagImage`: `{text, imageRepo, tag}`; for
`windowLiveTree`: `{nodes, repoIds}`). `expected` is the exact return value.

## Rules

**Probe (`classifyProbe`).** Input: the `GET <url>/api/v1/auth/config` answer and the
`GET <url>/health/version` answer, each `{status, body}` or `null` when nothing answered.

1. `authConfig` is `null` → `{state: 'not-found'}`.
2. `authConfig.status` is not 200–299, or its body is not a JSON object, or its `mode` is not a
   string that is non-empty after trimming → `{state: 'foreign'}` (the port is used by something
   else).
3. Otherwise `found`, with `authMode` = the trimmed `mode` and `supported` = (`authMode` is
   `none`).
4. `version` / `capabilities` come from `/health/version` only when it answered 200–299 with a JSON
   object: `version` = its trimmed non-empty string `version`, else `null`; `capabilities` = the
   string entries of its `capabilities` array, else `[]`. `embed` = `capabilities` contains
   `EMBED_CAPABILITY` (`vscode-embed-1`).

**Managed (`isManaged`).** True only when all hold: `composeFileExists`, `containerRunning`, a
non-empty `containerWorkingDir`, and that folder equals `installDir` after normalising both: trim,
drop trailing `/`; on Windows (`windows: true`) also `\` → `/` and lower case.

**Server actions (`serverActions`).** Start from all `false`, `note: null`.

1. `probe` is `foreign` → `note: 'port-in-use'`.
2. `probe` is `not-found` → `install: true` when `dockerEngine` and `dockerCompose`, else
   `note: 'docker-required'`.
3. `found` with `authMode` other than `none` → `note: 'sign-in'`.
4. `found`, mode `none`, not `managed` → `note: 'not-managed'`.
5. `found`, mode `none`, `managed` → `update: true`, `stop: true`.

Install is never offered while a Log Hub (or anything else) answers.

**Try update (`tryUpdatePlan`, FR-5a).** Input: the container that publishes the detected port
(`image` and its Compose labels `project`, `workingDir`, `configFiles`, `service`), the text of
each config file (`null` = unreadable) and the services of its Compose project.

1. No container → `{kind: 'no', reason: 'not-docker'}`.
2. Any of `project`, `workingDir`, `service` missing, or no config file → `not-compose`.
3. The image repository (the reference without `@digest` and without a `:tag` after the last
   `/`) does not end in the name `artisyn-log-hub` → `not-log-hub-image`.
4. A config file text is missing → `compose-unreadable`.
5. The number of lines across all files of the form `image: <repo>[:tag][@sha256:…]` (optionally
   quoted, optionally a trailing `# comment`) is not exactly 1 → `image-line` (a variable, a
   `build:` or two such lines are never guessed at).
6. Otherwise `kind: 'ok'` with the labels, the file holding that line, `imageRepo`, and
   `safeUpdate` = the project has a service named `db`.

**Retag (`retagImage`).** The one line rule 5 matches is rewritten to `<repo>:<tag>`; its
indent, quotes, trailing comment and `\r\n` stay, every other line is untouched. Not exactly one
such line → `null` (nothing is written).

**Update (`updateAvailability`).** `latestVersion` = `latestTag` without one leading `v` when the
rest is strict `x.y.z` (digits only, no pre-release), else `null`. `available` = `latestVersion`
is known AND `running` is strict `x.y.z` AND `running` < `latestVersion`, comparing the three
parts as numbers. `dev`, `local*` or `null` as `running` → never available.

**Release cache (`isReleaseCacheFresh`).** Fresh when the cache exists, both times parse, and
`0 <= now - checkedAt < RELEASE_CACHE_MAX_AGE_MS` (24 h). Otherwise stale (check again).

**Free space (`freeSpaceVerdict`).** `neededBytes = dbBytes + imageBytes`;
`shortfallBytes = max(0, neededBytes - freeBytes)`; `fits = (shortfallBytes = 0)`.

**Folder (`folderConnection`).** Effective `serverUrl` = the local config's `serverUrl` when it is
a non-empty string (trimmed), else the shared config's, else none.

1. None → `not-connected`, `serverUrl: null`.
2. It differs from `url` after stripping trailing `/` from both → `other-server` with that URL.
3. Equal → `older-hook` when both hook versions are strict `x.y.z` and the installed one is lower;
   otherwise `connected`.

**Window Live tree (`windowLiveTree`).** Input: the `GET /api/v1/otel/live` nodes in display order
(`key`, `type`, `parentKey`, `repoId`) and the repository ids of the window's connected folders.
The roots are the `repo` nodes whose `repoId` is one of those ids, in the server's order, each
repository once (the first node wins when it appears under two teams); `children` holds the keys
below each root, recursively, in the server's order. Home, teams and every other repository are
dropped. No ids or nothing live there → no roots.

**View Claude Sessions (`viewSessionsTarget`).** A repo id counts only as a positive integer.

1. `selectedRepoId` counts → `/repos/<selectedRepoId>`.
2. Else `folderConnected` and `folderRepoId` counts → `/repos/<folderRepoId>`.
3. Else `/main`.

**VS Code API version (`serverApiVersion`).** Input: the `vscodeApi` field of `/health/version`
(any JSON value, or absent) and the probe's `capabilities`. `classifyProbe` puts the result in
`apiVersion` of a `found` probe. `API_LEVELS` = level 1 `vscode-embed-1`, 2 `vscode-remote-1`, 3
`vscode-sessions-1` (table in
[vscode-extension-api-contract](../vscode-extension-api-contract.md) → API versions).

1. `vscodeApi` is a non-negative integer → it, even above what the extension knows (VX-V01, VX-V05).
2. Else the highest level whose capability, and the capability of every lower level, is listed;
   the first missing one stops the count (VX-V02, VX-V03). None → 0 (VX-V04).
3. A malformed `vscodeApi` (a string, a negative number, a fraction) counts as absent (VX-V06).

**Active Log Hub of a window (`activeServer`).** Every value is taken as its origin
(`serverOrigin`: `http(s)://host[:port]`, lower-case host, default port, path and query dropped;
anything that is not an http(s) URL counts as none).

1. `pinned` (switched to by hand in this workspace) → it, source `pinned`.
2. Else the first open folder whose hook has a `serverUrl` → it, source `project`.
3. Else the `logHub.url` setting without trailing slashes, source `settings`.

**Known Log Hubs (`knownServers`).** The local Log Hub, then the added ones in order, then the
active one, as origins, each once.

**Email prefill (`emailPrefill`).** The first of `stored`, `accountLabel`, `gitEmail` that is an
email after trimming (`x@y.z` with no spaces), trimmed; else `''`.

## Edge cases

- Nothing answers: VX-P01. HTML on the port: VX-P02. JSON without `mode`: VX-P03. Non-2xx with
  `mode`: VX-P04. Blank `mode`: VX-P05. JSON array: VX-P11.
- Older server without `capabilities`: VX-P07. `/health/version` silent or non-2xx: VX-P08,
  VX-P12. Non-string capability entries: VX-P10. Sign-in mode: VX-P09.
- Managed on Windows paths: VX-M05; case matters elsewhere: VX-M06; no label: VX-M07; container
  stopped: VX-M03.
- Compose missing with a running engine: VX-A03. Sign-in mode even when managed: VX-A07.
- `dev` / `local*`: VX-U04, VX-U05. Pre-release tag: VX-U07. Numeric, not string, comparison:
  VX-U08. Optional `v`: VX-U10.
- Cache exactly 24 h old: VX-C03; one second younger: VX-C04; future time: VX-C05.
- Free space exactly enough: VX-F02; one byte short: VX-F03.
- Local file wins: VX-D05; local file without `serverUrl`: VX-D06; empty local `serverUrl`:
  VX-D10; trailing slash: VX-D01; uncomparable hook version: VX-D09.
- Repo id 0: VX-S06. Lookup found nothing / 404: VX-S03.
- GitHub-style login label: VX-E03; git output with a newline: VX-E05.
- Try update: dev server VX-T01; plain `docker run` VX-T02; another image on the port VX-T03;
  unreadable file VX-T04; image from a variable VX-T05; two image lines VX-T08; mirror registry
  with a port, override file, quotes and comment, no `db` VX-T07.
- Retag: only the app line changes VX-T09; digest, quotes, comment and CRLF VX-T10; no line VX-T11.
- Active Log Hub: project wins over the setting VX-W02; pin wins over the project VX-W03; junk
  and paths VX-W04; setting slashes VX-W05. Known list duplicates VX-W06; active not added VX-W07;
  origin normalisation VX-W08.
- Window tree: a repository under two teams once VX-L01; folders' order is not the tree's VX-L02;
  no connected folder VX-L03; nothing live there VX-L04.

## Examples

Rows are grouped by function (prefix `VX-P` probe, `VX-M` managed, `VX-A` actions, `VX-U` update,
`VX-C` cache, `VX-F` free space, `VX-D` folder, `VX-S` sessions target, `VX-E` email, `VX-T`
Try update and retag, `VX-L` window Live tree, `VX-W` active and known Log Hubs). Each row's
`input` is `{fn, args}` with the argument shape of that function in `decisions.ts`.

Rows (95): [`docs/algorithm-examples/vscode-extension-decisions.json`](../../algorithm-examples/vscode-extension-decisions.json) — test data for the table test; every row is compared with `deepStrictEqual`.

## Mutations

- "Any answer on the port is a Log Hub" (no `mode` check) → VX-P02, VX-P03.
- "Ignore the status code of auth/config" → VX-P04.
- "Compare install folders case-sensitively on Windows" → VX-M05.
- "Offer install when Docker is there, whatever answers" → VX-A04.
- "Compare versions as strings" → VX-U08.
- "Treat `dev` as older than any release" → VX-U04.
- "Cache fresh up to and including 24 h" → VX-C03.
- "Shared config wins over local" → VX-D05.
- "Retag the first matching line" (no uniqueness check) → VX-T08.
- "Any image on the port can be retagged" → VX-T03.
- "Replace the whole line" (drop quotes / comment / CR) → VX-T10.
- "Keep the home and team levels in the window tree" → VX-L01.
- "The setting wins over the project's Log Hub" → VX-W02.
- "The project wins over a hand-picked Log Hub" → VX-W03.
- "Count every listed capability, gaps included" → VX-V03.
- "Trust `vscodeApi` whatever its type" → VX-V06.
- "Cap `vscodeApi` at the extension's own version" → VX-V05.

## Where the result is visible

The Servers tree: the "Local server" status and its Log Hub step (found with version, not found,
port in use), the Docker line in its tooltip, the info rows ("Docker with Compose v2 is required",
"Installed outside VS Code" with the Try update reason, "uses sign-in"), which of Install / Update /
Try update / Stop are offered (action rows and the context menu), each folder's project row, the rows of the native Live tree, and the panel page that
View Claude Sessions opens.
