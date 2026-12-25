---
type: "Task"
title: "Team Adjustments: Manager as Co-Owner, Trainer as Session Reader, Hook 4.0 Self-Bootstrap"
description: "A team manager becomes a full co-owner (everything except acting on the owner), the ADLC trainer role stays as an explained read-only session reader, and hook 4.0.0 sets up the per-user shared OTEL state itself on first use, so a teammate who only cloned the repo gets the shared receiver without running the installer."
---

# 2026-12-09: Team Adjustments: Manager as Co-Owner, Trainer as Session Reader, Hook 4.0 Self-Bootstrap

**Status:** done
**Archived:** 2026-12-25
**Priority:** medium
**Type:** feature
**Module(s):** server, client, hook, artisyn-hooks-installer, docs
**Owner:** denis.tsyplakov
**Created:** 2026-12-09
**Tracker:** GH-225 https://github.com/DataArt/artisyn-log-hub/issues/225

## Description

Goal: simplify the team access model. A manager is a co-owner who sees sessions and can do
everything the owner can, except removing, demoting or replacing the owner. The ADLC trainer role
stays as the role that reads other members' sessions, and the UI says what it grants. Access,
documentation and tests change accordingly.

Today (`docs/knowledgebase/authorization-and-authentificaiton.md` › team access modes) a
`restricted` team has two stacking role flags on `team_members`: `is_manager` and
`is_adlc_trainer`. They resolve through `RepositoriesService.resolveTeamScope()` /
`server/src/logs/team-scope.ts` into a 5-row matrix:

| caller in a `restricted` team | sessions | prompts | analytics |
|---|---|---|---|
| owner | all acknowledged members | yes | yes |
| trainer + manager | all acknowledged members | yes | yes |
| trainer only | all acknowledged members | yes | no (403) |
| manager only | all acknowledged members | no (masked `null`) | yes |
| plain member | own only | own only | no (403) |

On top of that, many routes are owner-only (`TeamOwnerGuard`, `SecretPatternOwnerGuard`,
`AdminOrTeamOwnerGuard`, `canInvite`, owner-only export surfaces, the secret audit's per-person
table), so a manager cannot manage the team either. The gap found on 2026-12-09: in a `restricted`
team neither the owner nor a manager can see who leaks secrets (`secret-team.service.ts` returns
404 for team aggregates unless `transparent`), while the owner can read the same secret in raw
prompts.

Target model in a `restricted` team (flags still stack; `transparent` unchanged):

| caller in a `restricted` team | sessions | prompts / raw logs | analytics & reports | manage team |
|---|---|---|---|---|
| owner | all acknowledged members | yes | yes | yes |
| manager (co-owner), with or without trainer | all acknowledged members | yes | yes | yes, except acting on the owner (FR-4) |
| trainer only (session reader) | all acknowledged members | yes | no (403) | no |
| member | own only | own only | no | no |

![Members tab as seen by a manager (co-owner)](wireframes/members-tab-manager-view.svg)

![Restricted-team disclosure modal](wireframes/disclosure-modal-restricted.svg)

![Team Secrets tab in a restricted team](wireframes/secrets-tab-restricted.svg)

**Part B — team install adjustments (owner, 2026-12-09).** The plugin is committed to the repo
(`.artisyn/marketplace/plugins/log-hub-hooks/`), so a teammate who clones the repo runs the hook
without ever running the installer on their machine. Today such a hook finds no
`~/.artisyn/otel/port.json` and falls back to the legacy per-project receiver with the warning "run
the installer to enable the shared receiver" (`env-context.js` `resolveOtelPort`, DD-6; see
`docs/knowledgebase/otel-receiver.md` § "User-level state" and `hook-api-versioning.md` § "Why old
hooks keep working"). Of the per-user state only `token` and `~/.artisyn/upload/` are created by the
hook; `port.json`, `repos.json` and `bin/` are written only by the installer.

User complaint behind Part B (2026-12-09): a user switches `HOME` / `USERPROFILE` dynamically, for
example a separate home per environment or run. They want the install to write **nothing** into the
home directory; each home must get its state only when the hook actually runs there. Today the
installer writes several things into the home that is current at install time:
- `port.json`, `token`, `repos.json`, `forward.json`, `bin/` under `~/.artisyn/otel/`;
- `~/.artisyn/installer/<version>/` (`downgrade-guard.ts`);
- the OTEL keys, and in `proxy` mode the DD-21 `SessionStart` entry, in `~/.claude/settings.json`;
- whatever its post-install receiver check leaves behind.

Every other home then has none of this, and the home that got it may never be used.

Target (owner, 2026-12-09):
- the installer never writes into the home directly: every per-user file is written by the hook's
  bootstrap. The installer's post-install check runs that bootstrap in the real current home and then
  verifies what it wrote, so the end result of an install is the same as today;
- the hook creates the missing per-user OTEL state itself, in the home that is current at the time
  of the run, on first use — so after the user switches `HOME`, the next session writes everything
  again in the new home;
- repos on the same machine run different hook versions and everything keeps working.

The hook version becomes **4.0.0** (owner decision; MAJOR because the install procedure changes).

## Functional Requirements

- **FR-1 — ADLC trainer stays, as a read-only session reader, and is explained.** The
  `is_adlc_trainer` flag and its access (all acknowledged members' sessions with prompts, raw logs,
  no analytics, no team management) are unchanged. The members tab (`TeamMemberRow.tsx`) and the
  access-mode copy (`access-mode-copy.ts`, `AccessModeBadge.tsx`) show next to the role a short
  explanation of what it grants — e.g. "ADLC trainer — can read all members' sessions and prompts;
  no analytics, cannot manage the team" — and the same kind of one-line explanation for manager.
- **FR-2 — Manager sees sessions with prompts.** In a `restricted` team a manager resolves to the
  same scope as the owner: every acknowledged member's sessions, prompt text, raw logs / Raw Logs
  tab, the session Logs tab. The `team-no-prompts` visibility state is removed; `TeamScope` keeps
  the team states `own-only` and `team-with-prompts` (owner, manager, trainer), plus the personal
  view; analytics stay gated separately (trainer-only gets 403).
- **FR-3 — Manager has full analytics.** Analytics, reports, OTEL tabs, budgets, Spend — whatever
  is gated by `analyticsAllowed` / `canSeeOtel` — are open to a manager exactly as to the owner.
- **FR-4 — Manager is a co-owner.** Every route and UI action that is owner-only today is open to a
  manager too: invites, member add / remove, granting and revoking the manager and trainer flags
  (including on other managers), team repositories (add / unlink), team settings (name, access
  mode), secret patterns, budgets, retention, team exports / imports (`sessions/export-scope`,
  `POST :repoId/export`), member disclosure dates, team repository config (settings, file
  categories, OKF section — `canEditTeamConfig` / `saveTeamConfig`), the team tool-monitor config,
  `POST :repoId/recompute-all-sessions`. One shared check ("owner or manager") replaces
  the scattered owner checks (`TeamOwnerGuard`, `SecretPatternOwnerGuard`, the owner branch of
  `AdminOrTeamOwnerGuard`, the owner branch of the invite check, `isOwner` in `teams.service.ts` /
  `secret-audit.controller.ts` / `harness-viewer-projection.ts`, every caller of
  `RepositoriesService.isTeamOwner()` including the direct check in the export-scope route, the
  `ownerOnly` option of `resolveUserTeamForUrl`, the owner check in `cancelInvitation`). The
  `isOwner` flag in `harness-viewer-projection.ts` is **not** widened: it means the session owner
  (personal skill bodies / MCP args stay hidden even from the team owner).
  Co-owner management rights depend only on `is_manager` and apply in both access modes; data
  visibility stays mode-dependent as today.
  - **Invitations.** The per-member `canInvite` flag stays: owner, managers and members with
    `canInvite` can invite. Owner and managers can toggle `canInvite` on non-owner members and
    cancel any pending invitation of the team. They see the team's pending invitations through a new
    additive route `GET /teams/:teamId/invitations` (owner or manager; others 404); `GET
    /invitations` is unchanged.
  - **Imports.** A manager's import for a team repository lands in the team they co-manage (the
    import-team lookup matches a team linking the URL where the caller is owner or manager); with
    no such team, today's behaviour stays.
  - **Owner-exclusive (owner decision, 2026-12-09):** a manager cannot remove the owner, demote the
    owner, change the owner's flags, transfer / take over ownership or delete the team. The controller passes the
    caller to `updateMember` / `removeMember`; a non-owner targeting the owner's row gets 403;
    `POST :teamId/transfer` and team deletion stay owner-only (403 for a manager). The owner
    deleting their own row via `DELETE :teamId/members/:ownerId` gets 400 "Owner cannot leave the
    team. Transfer ownership first.", as `leaveTeam` does.
- **FR-4a — Manager exports sessions (owner decision, 2026-12-09).** Session export is explicitly
  in scope for a manager: the export scope (`GET :repoId/sessions/export-scope`) and the ZIP
  (`POST :repoId/export`) give a manager the same set of sessions as the owner — every
  acknowledged member's sessions in the team's repositories, with prompts — and the export UI is
  shown to a manager. `assertRepoOwnerOrTeamOwner()` / `resolveExportVisibleUserIds()` accept a
  manager. Unacknowledged members stay excluded, as for the owner.
- **FR-5 — Secret audit for owner and manager in `restricted` teams.** The team Secrets tab shows
  the aggregates and the per-person table to the owner and managers in both access modes. A
  trainer-only member and a plain member of a `restricted` team keep the privacy note; in a
  `transparent` team members keep aggregates only. (`secret-team.service.ts` `aggregates()`,
  `TeamSecretAggregates`.)
- **FR-6 — Disclosure text.** The restricted-team disclosure a member acknowledges names who can
  read their prompts and secret findings: the owner, the managers, and (prompts only) the ADLC
  trainers. The transparent join disclosure is unchanged. Existing acknowledgements stay valid:
  no re-acknowledgement and no notice for current members (owner decision, 2026-12-09); the new
  text applies only to acknowledgements made after the upgrade.
- **FR-7 — Backward compatibility.**
  - No data migration: `is_manager` and `is_adlc_trainer` keep their meaning and columns; existing
    trainer, manager and trainer+manager rows keep working and an older server rolled back onto the
    DB keeps working.
  - API: request and response shapes of the member routes are unchanged (`isManager`,
    `isAdlcTrainer` stay); only the allowed callers widen.
  - The hook API is untouched.
- **FR-7a — Existing installations are upgraded automatically (owner decision, 2026-12-09).**
  Upgrading a running install applies the new model with no manual step by an admin or team owner:
  members who are already managers get the co-owner rights as soon as the new server starts,
  trainers keep their access unchanged, `transparent` teams are unchanged, and existing
  `disclosure_acknowledged_at` values are not touched. The upgrade path is checked on a DB that already holds
  pre-change rows (the world-v1 fixture carries trainer, manager and trainer+manager members) and
  noted in the changelog entry, so admins of current installs know what changed for their teams.
- **FR-8 — Documentation.** Update the KB (`authorization-and-authentificaiton.md` access matrix
  and scope table, `server-endpoint-map.md` guards legend, `secret-audit.md` team section,
  `otel-tabs.md`, `budgets.md`, `db-tables.md`, `legacy-design-decisions-map.md`), user docs in
  `user-docs/` (team roles with what each role grants, access modes) and the in-app help built from
  them, `docs/qaa-overview/scenarios/*`. The app-wide Data Collection Notice
  (`user-docs/data-collection-notice.md`) is corrected (managers see prompts); because the notice is
  consent-hashed, every user is asked once to accept the new text (owner decision, 2026-12-09).
- **FR-9 — Tests (three kinds only).**
  - API contract: update rows in `server/test/contract/registry/f10-teams-core.ts`,
    `f11-team-members.ts`, `f12-team-repos.ts`, `f13-invitations.ts` (plus the new
    `GET /teams/:teamId/invitations` row), `f14-repositories.ts`, `f18-session-delete-retention.ts`,
    `f23-export-import.ts`, `f24-tool-monitoring.ts`, `f27-secret-audit.ts` and the world-v1
    fixture (`world-v1.sql.ts`) — manager gets owner answers except the owner-exclusive actions
    (403), trainer-only keeps its current answers.
  - Scenario: extend the existing `tests/scenarios/auth/s-team-02/03/04.spec.ts`, `s-otel-01`
    and the `@S-SECRETS-01` team steps; update `tests/scenarios/helpers/teams.ts`.
  - Algorithm: `otel-live-tree.algo.spec.ts` rows only if the manager case changes the doc's rows
    file.
  - Also update `.claude/skills/big-prod-e2e-test/scripts/run.mjs` (team visibility checks).

### Part B — Hook 4.0.0: per-user OTEL state on first use

- **FR-10 — Self-bootstrap on `SessionStart`.** When the hook resolves the OTEL port
  (`resolveOtelPort`) and any piece of the per-user shared state is missing, it creates that piece
  before it announces the session, then continues in **shared** mode in the same session. Pieces:
  `port.json`, `token` (as today), this repo's entry in `repos.json`, `bin/`. Whatever already
  exists is reused and never rewritten, except the `bin/` upgrade in FR-10.4. This runs whatever
  `otelEnabled` says, as the installer does: since hook `3.0.0` the shared receiver is also the
  per-user upload runner.
  - **FR-10.1 — `port.json`.** The port is chosen by these rules, first match wins: (0) an
    `--otel-port` override saved in the repo-local config (FR-15); (1) the port in
    the user-level `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, when it is an Artisyn loopback endpoint
    (`http://127.0.0.1:<n>/v1/logs`); (2) a newly allocated port with the installer's algorithm:
    the `[25000, 65535]` range, prime-step probe from a random origin, bind probe plus loopback HTTP
    round-trip. The algorithm is a JS twin of `resolveSharedOtelPort` (`install.ts`) and is bounded
    by a time budget so that `SessionStart` stays fast. The file is created exclusively (`wx`, same
    shape `{version:1, port, allocatedAt}`). A process that loses the race reads the winner's file
    and uses its port.
  - **FR-10.2 — `token`.** Unchanged: `readOrCreateToken` (already created with `wx` by the hook).
  - **FR-10.3 — `repos.json`.** The hook upserts its own entry
    `{repoKey, gitRoot, otelDir, uploader, traces, installedAt, hookVersion}`, with the same shape
    and `version:1` as the installer's `upsertRepoEntry` (`user-state.ts`). Read-modify-write
    happens under a lock file with tmp + rename. Unknown top-level and entry fields are kept, and
    other repos' entries are never removed or changed. The entry is rewritten only when it is
    missing or one of its fields differs (`hookVersion`, `uploader`, `otelDir`, `traces`).
  - **FR-10.4 — `bin/`.** The hook copies its own `otel-receiver.js`, `otel-ensure-receiver.js` and
    `version.json` into `bin/` when `bin/` is missing or incomplete, or when `bin/version.json` is
    **older** (semver) than the hook's own. It never downgrades `bin/`. Copies run under a lock,
    with a re-check of the version inside the lock and tmp + rename per file, so two hooks of
    different versions starting at once leave the newer copy. A receiver that is already running is
    never restarted; this rule is unchanged.
  - **FR-10.0 — Home resolved per run.** Every per-user path is derived from `os.homedir()` (and
    `$CLAUDE_CONFIG_DIR` for Claude Code settings) at the moment of the run and never cached or
    copied into repo config. Each distinct home therefore gets its own complete state on its first
    session, and a home that is never used gets nothing.
  - **FR-10.5 — User-level OTEL settings (owner: the hook does it itself).** Claude Code `2.1.282`+ reads OTEL keys only from user or managed
    settings, so without them the receiver gets no OTEL data. The hook writes the same keys as the
    installer (`otel-env.ts`: `CLAUDE_CODE_ENABLE_TELEMETRY`, `OTEL_EXPORTER_OTLP_PROTOCOL`,
    `OTEL_EXPORTER_OTLP_COMPRESSION`, the logs and metrics endpoints, and the traces endpoint when
    `traces`) into the user settings (`$CLAUDE_CONFIG_DIR` or `~/.claude/settings.json`) **only
    when none of the OTEL connection keys is set there yet** and no `forward.json` exists. It makes
    the same backup as the installer and writes `forward.json` with `mode:'none'`. The keys take
    effect from the next Claude Code session, which the hook states in one `hook.log` `info` line.
    The hook never touches the user settings in these cases:
    - a foreign collector is configured: the hook writes one `warn` per session naming the fix
      ("run the log-hub installer to choose proxy / keep / replace");
    - managed settings already set the OTEL keys;
    - the user settings file is not valid JSON.

    On `SessionStart` the hook never adds the DD-21 user-level `SessionStart` entry. A foreign
    collector is handled (`proxy` / `keep` / `replace`, including the DD-21 entry for `proxy`) only
    when the installer invokes the bootstrap with the user's choice (FR-15); the bootstrap code does
    the write in that case too.
  - **FR-10.6 — Fail-soft.** Every step is best-effort and bounded in time. A failure writes one
    `hook.log` `warn` that names the step and the fix, never blocks or fails the session, and leaves
    the hook in today's legacy fallback for that session. Failures include a read-only home, no free
    port within the budget, and a lock held by another process past its timeout. A stale lock (dead
    owner, or older than its TTL) is taken over.
- **FR-11 — Mixed hook versions on one machine.** Every combination keeps working. The
  combinations are pinned in `hook-api-versioning.md` § "Why old hooks keep working":
  - a repo with a hook `≤ 2.29.0`: unaffected. It never reads `port.json` and keeps its own
    per-project receiver;
  - a repo with a hook `2.30.0`–`3.x`: from its next session it finds the `port.json` that a 4.0.0
    hook wrote and works in shared mode, exactly as after an installer run. Its sessions register
    with the shared receiver whatever that receiver's version is. It never writes `bin/` or
    `repos.json`, so it cannot break them;
  - an older installer run later in any repo reuses the existing `port.json` and `token` and may
    rewrite `bin/` with an older copy. The next 4.0.0 hook `SessionStart` upgrades it again
    (FR-10.4);
  - the 4.0.0 installer writes the home only through the hook's bootstrap (FR-15), so it follows
    the same reuse / never-downgrade rules as a session;
  - a running shared receiver of an older version meets a 4.0.0 hook: the capability `warn` only, as
    today;
  - first sessions in two repos at the same moment end up with one port, one token, both
    `repos.json` entries and the newer `bin/`.
- **FR-15 — The installer writes the home only through the hook (owner, 2026-12-09).** The
  installer's own code writes only inside the repository (`.artisyn/`, `.claude/settings*.json`,
  `.gitignore`, plus the `--otel-port` re-pin of other installed repos' repo-local files as today).
  Every per-user write is done by the hook's bootstrap, which the installer runs; the end result of
  an install in the current home is the same as today. Concretely:
  - **Post-install check = bootstrap + verification.** After installing the plugin files the
    installer runs the hook's bootstrap in the real current home with the user's choices (port pin,
    foreign-collector mode, traces). The bootstrap writes `port.json`, `token`, this repo's
    `repos.json` entry, `bin/`, the user-level OTEL keys / `forward.json` (and the DD-21 entry in
    `proxy` mode). The installer then verifies those files are present and correct and that the
    shared receiver answers the handshake, as today; a failure is reported, non-fatal, as today.
  - **Foreign collector.** The installer still detects a foreign collector (read-only) and asks
    `proxy` / `keep` / `replace` (`--otel-existing=…` non-interactively); it passes the choice to
    the bootstrap, which does the write.
  - **No `~/.artisyn/installer/`.** The downgrade guard (`downgrade-guard.ts`) unpacks its newer
    installer copy into `os.tmpdir()`.
  - **The installer may still read the home.** Reads are allowed: the user-level marketplace
    collision check, foreign-collector detection, showing the current `port.json` port.
  - **`--otel-port <n>`.** Saved in the repo-local config as an override that the hook uses when
    it creates `port.json` in any home (FR-10.1, rule 0). The installer passes it to the bootstrap,
    which re-pins an existing `port.json` in the install-time home as the installer does today; a
    `SessionStart` never rewrites an existing `port.json`.
  - **`uninstall`.** It keeps today's cleanup of the home state for installs made by older
    installers (it removes what they left), because removing is not installing.
  - **A home with older state.** State that an older installer already put into the current home
    is left as is and reused by the hook.
- **FR-12 — Version 4.0.0.** `hook/.claude/telemetry_tool/version.json` → `4.0.0`.
  `npm run build:hooks-installer` propagates it, and the dogfooded copy under
  `.artisyn/marketplace/plugins/log-hub-hooks/` (scripts and `.claude-plugin/plugin.json`) is
  refreshed (`.claude/rules/hook.md`). The hook ↔ server API is unchanged, so a 4.0.0 hook works
  against every supported server and older hooks work against the new server.
- **FR-13 — Documentation for Part B.** Update these docs:
  - `otel-receiver.md` (writer column of the state table, "Port resolution in the hook");
  - `hook-installation.md` (per-user state; the installer is no longer required for shared mode);
  - `hook-api-versioning.md` (the mixed-version rules of FR-11 replace "A new hook on a machine where
    the installer never ran");
  - `hook-system-overview.md`;
  - the hook's `INSTALL_HOOK.md` (through the `update-install-instructions` skill), `hook/README.md`
    and the install page in `user-docs/`: what a teammate who only cloned the repo needs, which is
    still their own API key in `.artisyn/config/log-hub.local.json`.

  Each change also gets a changelog entry.
- **FR-14 — Tests for Part B (three kinds only).**
  - Algorithm: the port choice of FR-10.1 and the `bin/` upgrade decision of FR-10.4 are pure
    decisions. Add them as rows to an existing algorithm doc if one covers port resolution;
    otherwise create one new doc `hook-user-state-bootstrap` in `docs/knowledgebase/algorithms/`,
    its rows file and one `__tests__/*.algo.test.js`.
  - Scenario: extend `tests/scenarios/hook/s-compat-01.spec.ts` with a step for a fresh fake home
    with no installer run: a 4.0.0 hook bootstraps, a frozen `2.28.0` hook keeps its own receiver,
    and both sessions upload. Extend `tests/scenarios/installer/s-inst-01.spec.ts` with these
    steps:
    - install under a fake home leaves exactly the bootstrap's state there and nothing
      installer-only (AC-14);
    - the first session under another fake home bootstraps it there;
    - re-running the installer rewrites nothing that is already current.

    The existing installer scenarios (`s-inst-01/02/04`, `s-hook-09`) that assert installer-written
    `port.json` / `repos.json` / user-settings keys are changed to assert them after the first hook
    session instead.
  - API contract: none, because no route changes.

## Non-Functional Requirements

- Security: no route may widen beyond "owner or manager of this team" (management) or "owner,
  manager or trainer" (reading sessions); non-members still get 404, the app-level `admin` role
  still grants no session data.
- One place decides "is owner or manager" on the server and one on the client; no per-route
  re-derivation.
- Part B: the bootstrap adds at most a bounded, small delay to the first `SessionStart` on a
  machine (target ≤ 1 s, port probe included) and none once the state exists (existence checks
  only). Every file stays under `~/.artisyn/` with the existing permissions (`0o600` on POSIX).
  The only exception is the user settings write of FR-10.5. No local path leaves the machine.
- Part B: only the hook's bootstrap code writes into the home — during a session or when the
  installer runs it. The only files outside `~/.artisyn/` it may touch are the user settings
  under FR-10.5 / FR-15.

## Acceptance Criteria

- [ ] AC-1 (FR-1): the members tab shows the trainer and manager toggles each with a one-line
  explanation of what the role grants; a trainer-only member reads members' sessions with prompts
  and gets 403 on analytics and on every management action, as today.
- [ ] AC-2 (FR-2): a manager of a `restricted` team opens a member's session and sees prompt text
  and the Raw Logs tab; a plain member still sees only own sessions.
- [ ] AC-3 (FR-3): a manager gets 200 on the team analytics / reports / OTEL routes where a plain
  member or trainer-only member of a `restricted` team gets 403.
- [ ] AC-4 (FR-4): a manager can invite, remove a member, grant / revoke manager and trainer
  (including on another manager), toggle `canInvite`, list and cancel the team's invitations, add /
  unlink a team repository, edit team settings, team repository config, tool-monitor config and
  secret patterns, recompute sessions and export the team — each with the same result as the
  owner, in both access modes; removing, demoting or changing the flags of the owner and
  transferring ownership or deleting the team answer 403 for a manager; the owner deleting their own row answers 400; a
  member with `canInvite` still invites; a plain member gets 404 / 403 as today.
- [ ] AC-4a (FR-4a): a manager of a `restricted` team sees the export action, the export scope lists
  the same members' sessions as for the owner, and the downloaded ZIP holds those sessions with
  prompts; an unacknowledged member's sessions are absent; a plain member cannot export the team.
- [ ] AC-5 (FR-5): in a `restricted` team the owner and a manager see the team secret aggregates and
  the per-person table; a trainer-only or plain member sees the privacy note and the aggregates
  route answers 404.
- [ ] AC-6 (FR-6): the restricted-team disclosure modal names owner, managers and trainers with
  what each can see; members who acknowledged before the upgrade are not asked again and stay
  visible.
- [ ] AC-7 (FR-7): no migration is added; member routes accept and return the same fields as
  before.
- [ ] AC-7a (FR-7a): on a DB that holds trainer-only, manager-only and trainer+manager members, the
  new server gives existing managers prompts and team management with no manual step, trainers keep
  their access, `transparent` teams are unchanged, and the changelog entry describes the change for
  current installs.
- [ ] AC-8 (FR-8): KB, user docs and in-app help describe the four roles (owner, manager, trainer,
  member) with what each grants.
- [ ] AC-9 (FR-9): contract and the touched scenarios pass in the final run.
- [ ] AC-10 (FR-10): on a fake home with no `~/.artisyn/otel/`, the first `SessionStart` of a
  4.0.0 hook creates `port.json`, `token`, this repo's `repos.json` entry and `bin/` (version
  4.0.0). The session runs in shared mode without the legacy warning. A second session in the same
  repo rewrites nothing.
- [ ] AC-10a (FR-10.5): with no OTEL keys in the user settings, the hook writes them with a backup
  and `forward.json` `mode:'none'`. With a foreign collector configured, the user settings are
  byte-identical afterwards and `hook.log` has the one `warn` naming the installer.
- [ ] AC-10b (FR-10.6): with a read-only `~/.artisyn/`, the session still runs and uploads in
  legacy mode, and `hook.log` has one `warn` naming the failed step.
- [ ] AC-11 (FR-11): in `s-compat-01` a frozen `2.28.0` hook and a 4.0.0 hook on the same fresh
  home both upload their sessions. An older `bin/` is upgraded and a newer one is never downgraded.
  An installer run after a bootstrap reuses the port and keeps both `repos.json` entries.
- [ ] AC-14 (FR-15, FR-10.0): `install` into a repo with a fake `HOME` / `USERPROFILE` leaves in that
  home the full state written by the bootstrap (same result as today) and no `~/.artisyn/installer/`;
  the post-install check reports the bootstrap's files as verified. A first session under a
  **different** fake home creates the full state there. `s-inst-01` checks both with snapshots of
  the fake homes.
- [ ] AC-12 (FR-12): `version.json`, the hook version the installer bundles and the dogfooded
  `plugin.json` say `4.0.0` (the installer package itself takes its usual patch bump).
- [ ] AC-13 (FR-13): the KB, `INSTALL_HOOK.md`, `hook/README.md` and user docs describe the
  first-use bootstrap and what a teammate still has to do (the API key).

## Open Questions

None. Resolved 2026-12-09 (`open_questions_ru.md`): the hook writes the user-level OTEL keys
(FR-10.5); the post-install check stays and runs the hook's bootstrap in the real home, then
verifies its output (FR-15).

## Common sense considerations

- A manager gets every `isTeamOwner()` / `ownerOnly` surface (team repo config, tool-monitor config, recompute, export-scope).
- Contract rows are added in every registry file whose routes widen (f10–f14, f18, f23, f24, f27).
- `canInvite` stays; owner and managers toggle it and cancel any team invitation.
- Team invitations are listed for owner and managers by a new additive `GET /teams/:teamId/invitations`.
- Manager acting on the owner → 403; owner deleting own row → 400, as `leaveTeam`.
- Co-owner management rights apply in both access modes; only data visibility depends on the mode.
- A manager's import lands in the team they co-manage.
- The hook writes the per-user OTEL state with the installer's own shapes and `version:1`, so
  older hooks, older receivers and the installer read it unchanged.
- `bin/` is only ever upgraded, never downgraded, by both the hook and the 4.0.0 installer.
- The teammate's API key is not part of the bootstrap: it stays a manual step in
  `log-hub.local.json`.

## Notes

<!-- Append timestamped notes here as work progresses -->

Review history: see `notes.md`.
