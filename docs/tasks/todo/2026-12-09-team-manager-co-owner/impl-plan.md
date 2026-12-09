# Implementation plan — Team Adjustments: Manager as Co-Owner, Trainer as Session Reader, Hook 4.0 Self-Bootstrap

## TL;DR

- **Part A: no new mechanism.** The single scope resolver `resolveTeamScope()` gives a manager the
  owner's `team-with-prompts` scope, and the `team-no-prompts` state is deleted from
  `TeamVisibilityScope`; `tsc` then lists every consumer. Every owner-only check is replaced by one
  server predicate, `isTeamOwnerOrManager`, plus one guard built on it, `TeamManagerGuard`, modelled
  on `TeamOwnerGuard`. `TeamOwnerGuard` stays only on `DELETE :teamId` and `POST :teamId/transfer`.
- **Owner-row protection.** It lives in the teams service: `updateMember` / `removeMember` now take
  the caller, a manager targeting the owner gets 403, and the owner removing their own row gets 400.
  The rejected alternative was a separate guard per route; the rule needs the target row, so it
  belongs where the row is loaded.
- **`harness-viewer-projection.ts` `isOwner` is not widened.** It means the session owner (the FR-23
  privacy rule), not the team owner. The requirements were updated to say so.
- **One new API route, no DB change.** The route is `GET /teams/:teamId/invitations`, owner or
  manager. There is no migration: the columns and their meaning stay. Every other change only widens
  which callers a route accepts. The app-wide Data Collection Notice text is corrected, so every user
  re-accepts it once (owner decision). The team disclosure does not ask for re-acceptance.
- **Part B: a new hook module `user-state-bootstrap.js` is the only code that writes per-user
  state.** The user-settings part of that work goes in a second new module, `user-otel-settings.js`. That state is `port.json`, `token`, the `repos.json` entry, `bin/`, the user-level OTEL
  keys, `forward.json` and the DD-21 entry. The module runs in two modes:
  - in **session** mode, from `SessionStart`, it is time-budgeted (1 s), fail-soft and never
    rewrites what exists, apart from upgrading `bin/`;
  - in **installer** mode, from a CLI the installer runs, the installer passes the user's choices,
    and the module does what the installer does today: it re-pins `port.json` and re-points the
    user settings keys that Log Hub owns.
- **The installer stops writing the home itself.** Its post-install check runs the bootstrap CLI in
  the real current home, then verifies the files and the receiver handshake. Per the owner, the
  result of an install is the same as today. The installer's TypeScript writers of the home state
  (port allocation, `port.json`, `repos.json`, `bin/`, user OTEL keys, `forward.json`, DD-21) move
  into the hook as JavaScript and are deleted from the installer. Only the uninstall removal helpers
  stay in the installer: the settings backup and shape check, `removeUserEnsureHook` and
  `removeRepoEntry`. Those overlaps are listed in the twins table. The rejected alternative kept full
  twin TypeScript and JavaScript writers, which drift.
- **A foreign collector in a new home is not touched at `SessionStart`.** The hook writes one
  `warn` that names the installer. `proxy` / `keep` / `replace` are applied only when the installer
  passes an explicit choice. The rejected alternative replayed the choice saved at install in every
  home: it could replace a collector the user never saw.
- **External surface:**
  - one new route;
  - the member, invitation, export, secret and repo-config routes admit managers;
  - a manager now gets prompts and members' e-mails that were masked;
  - the Data Collection Notice text changes;
  - hook `4.0.0`;
  - a new repo-local config key `otelPortPin`;
  - a new hook CLI `user-state-bootstrap.js` (stdin/stdout JSON) that the installer runs;
  - the installer no longer creates `~/.artisyn/installer/`.

  The hook ↔ server API does not change.

## Reference

[requirements.md](requirements.md). Owner answers are in `open_questions_ru.md` and are already
reflected in FR-4, FR-8, FR-10.5, FR-15 and AC-14.

## Architecture decisions

### Part A — server

- `RepositoriesService.isTeamOwnerOrManager(teamId, userId)` replaces `isTeamOwner()` at all seven
  callers: export scope, recompute, `canEditTeamConfig`, `saveTeamConfig`, the tool-monitor
  `canEdit` and save, and `resolveSessionLogsAccess`. `isTeamOwner()` is kept only where "owner"
  really means the owner: transfer and delete.
- `TeamManagerGuard` mirrors `TeamOwnerGuard` (unknown team or non-member → 404, member who is not
  owner or manager → 403, sets `request.team`). `SecretPatternOwnerGuard` is re-based on it and keeps
  its 403 → 404 mapping.
- `AdminOrTeamOwnerGuard` (retention) becomes "admin, or owner or manager of any team". The client's
  Admin Panel link follows the same rule.
- `resolveUserTeamForUrl`'s `ownerOnly` option becomes `managerOrOwner`: it joins `team_members` on
  `is_manager`. `resolveOrCreateImportTeam` looks up teams the same way, so a manager's import lands
  in the team they co-manage.
- Export: `assertRepoOwnerOrTeamOwner()` accepts a manager of a team that links the repo, and the
  export set (`resolveExportVisibleUserIds()`) is unchanged, so a manager exports the same sessions
  as the owner.
- Teams service:
  - the invite check becomes "owner, manager or `canInvite`";
  - `cancelInvitation` and the toggling of `canInvite` accept owner or manager;
  - `getMembers` returns `canSeeAcknowledgement` to managers;
  - the new team-invitations list reuses the select of `listInvitations`, filtered by team.
- Secrets: `SecretTeamService.aggregates(teamId, accessMode, canSeeTeam)` returns aggregates in
  both modes when `canSeeTeam` (owner or manager), and the per-person table under the same
  condition. In `restricted` mode it returns 404 otherwise. In `transparent` mode members keep
  aggregates only.
- Masking stays in the projections (KB rule). Only the `team-no-prompts` branches disappear.
  `PROMPT_HIDDEN_LABEL` stays on the client as a `null` fallback.

### Part A — client

- `canManageTeam(team, userId)` sits next to `teamWideAccess` in `client/src/viewer/tab-ids.ts`. It
  is owner or `myIsManager`, in both access modes. It replaces every `ownerId === user.id`
  management gate. Transfer ownership and delete team keep a strict `isOwner`.
- All role and mode copy stays in `access-mode-copy.ts`: role explanations, `ROLE_HELP_ROWS`, the
  disclosure bullets and the access-mode description. The texts follow the three wireframes.

### Part A — fixture and docs

- The world-v1 fixture changes **append-only**: one new trainer+manager member is added in a team,
  plus one disposable member as a mutation target. Existing ids do not shift.
- User docs get a new page, `user-docs/team-roles.md`, with an entry in `nav.json`. It describes the
  four roles and the two access modes; the in-app help is generated from it. The scattered mentions
  link to it.

### Part B — `user-state-bootstrap.js` internal contract

`bootstrapUserState(opts) → result`, CommonJS, synchronous where possible, with a time budget.

- **`opts`:**
  - `cwd`
  - `mode: 'session' | 'installer'`
  - `budgetMs` (session 1000; installer is unbounded and uses today's installer probe)
  - `traces`
  - `otelPortPin?` (read from `log-hub.local.json` `otelPortPin`, or passed by the installer)
  - `otelExisting?: 'proxy' | 'keep' | 'replace'` and `signals?` (installer only)
  - `sessionId?` (for `hookLog` and once-per-session gating)
- **`result`:**
  - `{ ok, port, created: string[], upgraded: string[], warnings: {step, message}[], settingsWritten: boolean, settingsSkippedReason?: 'foreign' | 'managed' | 'invalid-json' | 'already-set' }`
  - `created` and `upgraded` name the state pieces: `port.json`, `token`, `repos`, `bin`, `user-settings`, `forward.json`, `dd21`.
  - `upgraded` also covers installer-mode re-pins: `port.json`, plus `user-settings` when owned keys
    are re-pointed.
- **Port choice (FR-10.1).** A pure function, `chooseOtelPort({pin, userLogsEndpoint, origin, shift, i})`,
  produces the candidate sequence. The probe loop stops at the deadline. The constants come from the
  installer: range `[25000, 65535]`, step 7919, at most 1000 probes. In session mode the
  per-candidate probe uses short timeouts so the 1 s budget holds.
- **`bin/` (FR-10.4).** A pure function, `binUpgradeDecision(binVersion | null, filesComplete, hookVersion) → 'copy' | 'keep'`,
  decides. The copy runs under the shared lock with a re-check inside the lock.
- **Lock.** One lock file, `~/.artisyn/otel/.bootstrap.lock`, with the body
  `{pid, startedAt, version}`. Staleness follows the receiver's uploader lock (dead pid or TTL). It
  guards the read-modify-write of `repos.json` and the copy of `bin/`.
- **Installer-mode re-pin.** In installer mode, an `otelPortPin` that differs from the existing
  `port.json` rewrites `port.json`. User settings keys that Log Hub owns are re-pointed to the shared
  port, matching today's `mergeUserOtelEnv` / `isArtisynOwnedOtelValue`: a legacy per-project port
  or an old pin counts as owned. Session mode never does either.
- **Ordering in `lifecycle-hook` `SessionStart`.**
  1. Snapshot the state of the user settings: whether the OTEL keys are present.
  2. `bootstrapUserState`.
  3. `resolveOtelPort`.
  4. `buildReceiverLaunch`, so shared mode applies in the same session.
  5. The existing `checkOtelEndpoints` (it needs the announced port) judges by the snapshot from
     step 1. The first session therefore still reports that its own OTEL keys are missing, because
     they only take effect from the next session.

  Only `SessionStart` runs the bootstrap. The other callers of `resolveOtelPort` only read.
- **Logging.** The "keys take effect from the next Claude Code session" line uses the existing
  `result` event; no new event type is added. Failures produce one `warn` per step, gated with
  `claimSessionWarning`.
- **Foreign-collector handling.** It moves from the installer's TypeScript into a hook module,
  `user-otel-settings.js`: apply `none` / `keep` / `replace` / `proxy`, back up the settings, write
  `forward.json`, add the DD-21 entry. The installer keeps only the read-only detection and the
  prompt. Any logic that stays on both sides is registered in `twins-and-cross-cutting-rules.md`.
- **Installer flow.**
  1. Install the plugin files into the repo.
  2. Run `node <plugin>/scripts/user-state-bootstrap.js --installer` (plan on stdin, result on
     stdout, per External surface).
  3. Write the port-dependent repo-local config (`otelReceiverPort`, the
     `.claude/settings.local.json` mirror) from the result's port, then run `repinOtherRepos` when a
     pin was given.
  4. Verify the files the result lists plus the receiver handshake in the real home. A failure is
     reported and is not fatal, as today.
- **Uninstall is unchanged.** It still removes home state, including state that older installers
  left.

## External surface

### API

- **New: `GET /api/v1/teams/:teamId/invitations`.** Auth is a session cookie plus
  `TeamManagerGuard`: owner or manager gets 200, any other member 404, and a non-member 404. The
  response is the same item shape as `GET /invitations`, including `hasTrainer`, limited to the
  team's pending invitations. This is additive and compatible.
- **Widened callers, request and response shapes unchanged, compatible:**
  - Team, member and repo routes now use `TeamManagerGuard`:
    - `PATCH /teams/:teamId` (name and access mode)
    - `PATCH` / `DELETE /teams/:teamId/members/:userId`
    - add, unlink and remove of team repos
    - the `canInvite` toggle
  - Unchanged and owner-only: `DELETE /teams/:teamId` and `POST /teams/:teamId/transfer` (a manager
    gets 403).
  - New 403 / 400 answers on the member routes:
    - a manager targeting the owner's row: 403;
    - `DELETE /teams/:teamId/members/:ownerId` by the owner: 400 "Owner cannot leave the team.
      Transfer ownership first."
- **Invitations:** `POST` invite (owner, manager or `canInvite`) and cancel (owner or manager).
  `GET /invitations` is unchanged.
- **Session data:** the session list, session detail and logs, the Raw Logs tab and the OTEL live
  and facts routes give a manager `firstPrompt` and prompt text where they were `null` / 403 before.
  Members' e-mails that were masked for a manager are now unmasked: the tool-monitoring
  `maskOwnerEmail`, the active-sessions analytics rows and the OTEL facts reader. The fields are the
  same; for a manager they now hold values. The disclosure and notice say that managers see sessions
  and prompts, which covers the e-mails.
- **Analytics, reports, OTEL tabs, budgets and Spend:** unchanged for managers, who already pass
  `analyticsAllowed`.
- **Export and import:** `GET /repositories/:repoId/sessions/export-scope` and
  `POST /repositories/:repoId/export` admit a manager with the owner's set. An import by a manager
  lands in the co-managed team.
- **Repo settings:** `canEditTeamConfig`, `saveTeamConfig`, the tool-monitor config view and save,
  and `POST /repositories/:repoId/recompute-all-sessions` admit a manager.
- **Secret audit:** the team aggregates route returns 200 to the owner and managers in `restricted`
  teams, with the per-person table. It still returns 404 to trainer-only and plain members of a
  `restricted` team. Transparent teams are unchanged. Secret-pattern routes admit a manager.
- **Retention:** `GET /api/v1/admin/retention` admits an owner or manager of any team.
- **Members response:** `GET /teams/:teamId/members` gives managers `disclosureAcknowledgedAt` and
  the related state, which used to be owner-only. The shape is unchanged.

### DB

- None. There is no migration, no new column and no backfill. `is_manager` and `is_adlc_trainer`
  keep their meaning, and a rolled-back older server keeps working on the same data. The world-v1
  test fixture gains appended rows, which is test data only.

### Other

- **Data Collection Notice** (`user-docs/data-collection-notice.md`): the restricted-team paragraph
  now says that managers see prompts. The text is consent-hashed, so every user is asked once to
  accept it (owner decision).
- **Restricted-team disclosure text:** new wording for new acknowledgements. Existing
  `disclosure_acknowledged_at` values stay valid and nobody is re-asked.
- **Hook version `4.0.0`:** the bundled hook version is `4.0.0`; the installer package takes its
  usual patch bump. The hook ↔ server API does not change, so it is compatible both ways.
- **Per-user files** (`~/.artisyn/otel/port.json`, `token`, `repos.json`, `forward.json`, `bin/`):
  - **Shapes:** unchanged, `version:1`. The `repos.json` entry keeps
    `{repoKey, gitRoot, otelDir, uploader, traces, installedAt, hookVersion}`, and unknown fields
    are preserved.
  - **Writers:**
    - before: the installer, plus `token` by the hook;
    - now: only the hook's bootstrap.
  - **Compatibility:**
    - hooks from `2.30.0` to `3.x` read these files unchanged;
    - hooks up to `2.29.0` never read them;
    - an older installer run later reuses `port.json` and `token`, and may rewrite `bin/` with an
      older copy; the next 4.0.0 `SessionStart` upgrades it again.
- **New lock file** `~/.artisyn/otel/.bootstrap.lock` (`{pid, startedAt, version}`). Older hooks
  and installers ignore it.
- **User settings** (`~/.claude/settings.json` or `$CLAUDE_CONFIG_DIR`): the OTEL keys are the
  installer's full set (`otel-env.ts` `OTEL_ENV_KEYS`, plus `OTEL_TRACE_ENV_KEYS` when `traces`),
  with the backup `<settings>.artisyn-bak`.
  - **Who writes them:**
    - at `SessionStart`: the hook, only when no OTEL connection key and no `forward.json` exist, the
      managed settings do not set the keys, and the file is valid JSON;
    - the DD-21 entry, the `proxy` / `keep` / `replace` changes and the re-pointing of keys that
      Log Hub owns to the current shared port: only in installer mode, as the installer does today.
  - **Compatibility:** the values are the same as the installer writes today.
  - **Uninstall:** it still restores and removes them, from the installer.
- **Repo-local config `.artisyn/config/log-hub.local.json`:** a new optional key,
  `otelPortPin: number`, written only by `--otel-port`. Rule 0 of the port choice reads it. Older
  hooks ignore it. `otelReceiverPort` and the `.claude/settings.local.json` mirror are written from
  the bootstrap's port, as today.
- **New hook CLI** `scripts/user-state-bootstrap.js --installer`:
  - **stdin:** JSON `{cwd, traces, otelPortPin?, otelExisting?, signals?}`.
  - **stdout:** the `result` JSON from Architecture decisions. Exit code 0 means it ran, even with
    warnings; non-zero means it crashed.
  - It is used only by an installer of the same version, which spawns the CLI from the plugin it has
    just installed.
  - It and the new `user-otel-settings.js` are added to `HOOK_JS_FILES`, so both ship in the plugin.
- **Installer CLI:** the flags are unchanged (`--otel-port`, `--otel-existing=proxy|keep|replace`,
  traces). The installer no longer creates `~/.artisyn/installer/<ver>/`: the downgrade guard
  unpacks into `os.tmpdir()`.
- **`hook.log`:** new `warn` lines (one per failed bootstrap step; foreign collector found → "run the
  log-hub installer to choose proxy / keep / replace") and one `result` line when the keys are
  written. There is no new event type.

## Test coverage plan

- **API contract:**
  - rows in `server/test/contract/registry/` files `f10-teams-core`, `f11-team-members`,
    `f12-team-repos`, `f13-invitations` (plus the new `GET /teams/:teamId/invitations` row),
    `f14-repositories`, `f18-session-delete-retention`, `f23-export-import`, `f24-tool-monitoring`
    and `f27-secret-audit`;
  - the existing manager rows that pin `team-no-prompts` masking are updated to expect prompts and
    e-mails: `f17-sessions` (e.g. `F17-list-team-restricted-manager`), `f25-otel` (e.g.
    `F25-team-no-prompts-skill-keys`) and `f14-repositories` (e.g.
    `F14-contexts-team-restricted-manager`);
  - each row covers three cases: a manager gets the owner's answer, a manager acting on the owner
    gets 403 (and transfer and delete are 403 too), and a trainer-only member keeps its answers;
  - the world-v1 fixture is extended append-only.
- **Scenario, Part A:**
  - extend `tests/scenarios/auth/s-team-02/03/04.spec.ts` with steps for a manager who reads prompts,
    manages members and invitations, and is refused on the owner's row;
  - extend `s-otel-01` (a manager gets OTEL with prompts) and the `@S-SECRETS-01` team steps (a
    manager sees the per-person table in a restricted team, a trainer sees the note);
  - update `tests/scenarios/helpers/teams.ts`;
  - update `.claude/skills/big-prod-e2e-test/scripts/run.mjs` for the team visibility checks.
- **Algorithm, Part B:** create `docs/knowledgebase/algorithms/hook-user-state-bootstrap.md`, its
  rows file `docs/algorithm-examples/hook-user-state-bootstrap.json` and one
  `hook/.claude/telemetry_tool/__tests__/hook-user-state-bootstrap.algo.test.js`. The rows cover:
  - the port candidate sequence and the pin / endpoint rules (`chooseOtelPort`);
  - `binUpgradeDecision`;
  - the user-settings write decision (none / foreign / managed / invalid-json / already-set).
- **Algorithm, Part A:** none. No algorithm doc or rows file encodes `team-no-prompts`.
- **Scenario, Part B:**
  - extend `tests/scenarios/hook/s-compat-01.spec.ts`: on a fresh fake home with no installer run, a
    4.0.0 hook bootstraps and a frozen `2.28.0` hook keeps its own receiver, and both upload; a
    `3.x` frozen hook then uses the shared state; an older `bin/` is upgraded and a newer one is
    kept;
  - extend `tests/scenarios/installer/s-inst-01.spec.ts`:
    - install leaves the bootstrap's full state and no `~/.artisyn/installer/`;
    - the post-install check reports it as verified;
    - a first session under a second fake home bootstraps there;
    - re-install rewrites nothing that is current;
  - adjust `s-inst-02`, `s-inst-04` (P/K/R/U now go through installer mode) and `s-hook-09` step 13
    (no `port.json` now leads to shared mode after the bootstrap). Add a read-only-home step
    (AC-10b) and a foreign-collector `warn` step (AC-10a) to `s-compat-01`.

## Visual/UX notes

- **Members tab** (`wireframes/members-tab-manager-view.svg`):
  - the header line for a manager;
  - the role columns read MANAGER "co-owner" and ADLC TRAINER "session reader", with a one-line
    explanation each;
  - the owner row is read-only for managers;
  - Remove appears on other managers' rows;
  - the "What each role grants" table has four rows;
  - Transfer ownership shows the note "Only the team owner can transfer ownership".
- **Disclosure modal** (`wireframes/disclosure-modal-restricted.svg`): four paragraphs (owner,
  managers, trainers, admins). The transparent modal is unchanged.
- **Team Secrets tab** (`wireframes/secrets-tab-restricted.svg`): variant A (owner or manager)
  shows the aggregates and the per-person table; variant B (trainer or member) shows the note
  "shown only to the owner and managers".
- **Invitations tab:** it lists from the new team route, and Cancel is shown to the owner and
  managers.

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Server: owner-or-manager access model | 6 | First; pins scope + predicate + guard |
| 2 | Server: teams, invitations, secrets, export/import | 6 | Uses chunk 1 predicate/guard |
| 3 | Client: co-owner UI and role copy | 6 | Builds against External surface (API) |
| 4 | Part A docs and notice | 4 | After 1–3 so docs match behaviour |
| 5 | Part A tests: fixture, contract, scenarios | 5 | After 1–3 |
| 6 | Hook: `user-state-bootstrap` + user OTEL settings module | 6 | Independent of Part A |
| 7 | Hook wiring + 4.0.0 release | 4 | After 6 |
| 8 | Installer: bootstrap-driven install and check | 6 | After 7 (spawns the hook CLI); `s-inst-*` / `s-hook-09` are expected red until chunk 9 |
| 9 | Part B docs, algorithm doc and scenarios | 6 | Last; turns the installer scenarios green again |

### Chunk 1 — Server: owner-or-manager access model
The single resolver and a single predicate/guard give a manager the owner's data scope and management rights.
Where: `server/src/logs/` (`repositories.service.ts`, `team-scope.ts`, `session-logs-access.ts`, `team-repo-config.ts`), `server/src/common/guards/`, scope consumers flagged by tsc (analytics, budgets, otel readers, tool-monitoring, repositories controller)
- [ ] `resolveTeamScope()` returns `team-with-prompts` for a manager in a `restricted` team; `'team-no-prompts'` no longer exists in `TeamVisibilityScope` and server typecheck passes.
- [ ] `isTeamOwnerOrManager` replaces `isTeamOwner()` at every caller listed in Architecture decisions; `isTeamOwner()` remains only for owner-exclusive actions.
- [ ] `TeamManagerGuard` exists with the 404/403 semantics of Architecture decisions; `SecretPatternOwnerGuard` is based on it; `AdminOrTeamOwnerGuard` admits owner or manager of any team.
- [ ] `resolveUserTeamForUrl` owner-only option admits managers (team repo config, tool-monitor config, recompute, export scope).
- [ ] `resolveSessionLogsAccess` lets a manager read a member's logs and Raw Logs.
- [ ] `harness-viewer-projection.ts` is unchanged.

### Chunk 2 — Server: teams, invitations, secrets, export/import
Team management, invitations, secret audit and export/import follow the co-owner model.
Where: `server/src/teams/` (service + controller), `server/src/secrets/` (team service + audit controller), `server/src/logs/repository-export-import.controller.ts` and the export/import helpers in `repositories.service.ts`
- [ ] Team routes use `TeamManagerGuard` except `DELETE :teamId` and `POST :teamId/transfer`, which stay owner-only (403 for a manager), per External surface.
- [ ] `updateMember` / `removeMember` take the caller: non-owner targeting the owner → 403; owner deleting own row → 400 with the `leaveTeam` message; manager can grant/revoke manager and trainer on non-owner members, including other managers.
- [ ] Invite = owner, manager or `canInvite`; cancel and `canInvite` toggle = owner or manager; `GET /teams/:teamId/invitations` returns the team's pending invitations per External surface; `getMembers` gives managers the acknowledgement fields.
- [ ] Team secret aggregates and the per-person table are returned to owner and managers in both modes; trainer-only and plain members of a `restricted` team get 404.
- [ ] Export scope and ZIP give a manager the owner's session set (acknowledged members, with prompts); import by a manager lands in the co-managed team.
- [ ] Server lint, typecheck and algorithm tests pass.

### Chunk 3 — Client: co-owner UI and role copy
The UI shows management actions to managers and explains each role.
Where: `client/src/viewer/tab-ids.ts`, `client/src/viewer/lib/access-mode-copy.ts`, `client/src/viewer/pages/teams/**` (members, repositories, invitations tabs, secret patterns), `components/teams/TeamDisclosureModal.tsx`, `AccessModeBadge.tsx`, `pages/repository/secrets/TeamSecretAggregates.tsx`, `components/AppLeftNav.tsx`, `TeamsPage.tsx`, client API module for invitations
- [ ] `canManageTeam(team, userId)` exists next to `teamWideAccess` and gates every management action; transfer and delete stay owner-only.
- [ ] The members tab matches `members-tab-manager-view.svg`: role explanations, read-only owner row for managers, Remove on other managers, 4-row role table.
- [ ] The restricted disclosure modal matches `disclosure-modal-restricted.svg`; `AccessModeBadge` and the access-mode description name managers.
- [ ] The team Secrets tab matches `secrets-tab-restricted.svg` (variant A for owner/manager in both modes, variant B otherwise).
- [ ] The invitations tab lists from `GET /teams/:teamId/invitations` and shows Cancel to owner and managers; the Admin Panel link shows for owner or manager of any team.
- [ ] Client lint, typecheck and algorithm tests pass; a visual check of the members, secrets and invitations tabs as a manager matches the wireframes.

### Chunk 4 — Part A docs and notice
KB, user docs, help and the Data Collection Notice describe the four roles.
Where: `docs/knowledgebase/` (articles listed in FR-8), `user-docs/` (new `team-roles.md`, `nav.json`, `data-collection-notice.md`, pages that mention roles), `docs/qaa-overview/scenarios/*`
- [ ] The KB access matrix, scope table, guards legend and secret/OTEL/budget sections state the model in requirements (four roles, no `team-no-prompts`, the owner-exclusive actions).
- [ ] `user-docs/team-roles.md` exists, is in `nav.json`, and existing role mentions link to it; `npm run build:help` includes it.
- [ ] `data-collection-notice.md` says managers see prompts in a `restricted` team.
- [ ] `npm run scan:shipped` passes.

### Chunk 5 — Part A tests: fixture, contract, scenarios
Contract rows and scenario steps pin the new access model, including on pre-existing rows.
Where: `server/test/contract/` (world-v1 fixture, registry f10–f14, f17, f18, f23–f25, f27), `tests/scenarios/auth/s-team-02/03/04`, `s-otel-01`, `secrets/s-secrets-01`, `tests/scenarios/helpers/teams.ts`, `.claude/skills/big-prod-e2e-test/scripts/run.mjs`
- [ ] World-v1 gains a trainer+manager member and a disposable member, appended without shifting existing ids.
- [ ] Every registry file whose routes widen has rows for manager = owner answer, manager on owner row / transfer / delete = 403, owner self-delete = 400, trainer-only unchanged; the new invitations route has its row; the f14, f17 and f25 manager rows that pinned masking now expect prompts and e-mails.
- [ ] Scenario steps cover AC-1…AC-6 and AC-7a (manager reads prompts, manages members and invitations, exports, sees per-person secrets; trainer refused on analytics and management; pre-existing acknowledgements stay valid).
- [ ] `big-prod-e2e-test` team visibility checks expect manager prompts.
- [ ] The touched scenarios pass on the dev stand.

### Chunk 6 — Hook: `user-state-bootstrap` and user OTEL settings module
The hook can create every per-user state piece itself, per the internal contract.
Where: `hook/.claude/telemetry_tool/` (new `user-state-bootstrap.js`, new `user-otel-settings.js`, `user-state.js`, `env-context.js` helpers)
- [ ] `bootstrapUserState(opts)` exists with the `opts` / `result` contract of Architecture decisions and creates `port.json` (exclusive `wx`, race loser reuses the winner), `token`, the `repos.json` entry (lock, tmp + rename, unknown fields kept, rewritten only on a field difference) and `bin/` (never downgraded).
- [ ] `chooseOtelPort` and `binUpgradeDecision` are pure exported functions; the session-mode probe honours `budgetMs`.
- [ ] `user-otel-settings.js` applies `none` at `SessionStart` only under the FR-10.5 conditions (backup, `forward.json` `mode:'none'`), and `proxy` / `keep` / `replace`, DD-21 and the re-pin of `port.json` and of keys Log Hub owns only in installer mode, with the shapes listed in External surface.
- [ ] Every step is fail-soft: one `warn` per failed step naming the fix, a stale lock is taken over, and on failure the session continues in legacy mode.
- [ ] The CLI entry (`--installer`, stdin plan, stdout result) works per External surface.
- [ ] Hook algorithm tests pass; the new files are CommonJS and run on every supported Node LTS.

### Chunk 7 — Hook wiring and 4.0.0 release
`SessionStart` bootstraps before choosing the receiver; the hook ships as 4.0.0.
Where: `hook/.claude/telemetry_tool/` (`lifecycle-hook.js`, `env-context.js`, `version.json`), `scripts/build-hooks-installer.js` (`HOOK_JS_FILES`), dogfooded `.artisyn/marketplace/plugins/log-hub-hooks/`
- [ ] `SessionStart` follows the ordering in Architecture decisions (settings snapshot → `bootstrapUserState` → `resolveOtelPort` → `buildReceiverLaunch` → `checkOtelEndpoints` judged by the snapshot); a fresh home runs in shared mode in its first session without the `legacy-receiver` warn and still reports that its OTEL keys take effect next session; a second session rewrites nothing.
- [ ] `resolveOtelPort` honours `otelPortPin` only through the bootstrap (rule 0) and never rewrites an existing `port.json`.
- [ ] `version.json` is `4.0.0`; new files are in `HOOK_JS_FILES`; `npm run build:hooks-installer` ran and the dogfooded scripts and `plugin.json` say `4.0.0` (per `.claude/rules/hook.md`).
- [ ] Hook algorithm tests and the build-script tests pass.

### Chunk 8 — Installer: bootstrap-driven install and check
The installer writes the home only through the hook's bootstrap and verifies its output.
Where: `artisyn-hooks-installer/src/` (`install.ts`, `user-state.ts`, `user-settings.ts`, `foreign-otel.ts`, `downgrade-guard.ts`, `index.ts`)
- [ ] `install` / `upgrade` run the bootstrap CLI of the just-installed plugin with the user's choices (pin, `--otel-existing`, traces) and write no home file themselves; the installer's own home writers are removed (only the uninstall removal helpers stay).
- [ ] The port-dependent repo-local config and `repinOtherRepos` use the port the bootstrap returned; `--otel-port` is also saved as `otelPortPin`.
- [ ] The post-install check verifies each file the result lists and the receiver handshake in the real home and reports a failure non-fatally, as today.
- [ ] The downgrade guard unpacks into `os.tmpdir()`; nothing is created under `~/.artisyn/installer/`.
- [ ] `uninstall` still removes home state left by older or current installs.
- [ ] The installer's own build and checks pass (`npm run build:hooks-installer`, build-script tests).

### Chunk 9 — Part B docs, algorithm doc and scenarios
The bootstrap is documented and its behaviour pinned by algorithm rows and scenario steps.
Where: `docs/knowledgebase/` (`otel-receiver.md`, `hook-installation.md`, `hook-api-versioning.md`, `hook-system-overview.md`, `twins-and-cross-cutting-rules.md`, new `algorithms/hook-user-state-bootstrap.md`, `index.md`), `docs/algorithm-examples/`, `hook/README.md`, `INSTALL_HOOK.md` (via `update-install-instructions`), `user-docs/` install page, `tests/scenarios/hook/s-compat-01`, `tests/scenarios/installer/s-inst-01/02/04`, `s-hook-09`, `docs/changelog/`
- [ ] The algorithm doc `hook-user-state-bootstrap` and its rows file exist; the table test runs the rows and passes.
- [ ] The KB articles describe the bootstrap as the writer of per-user state, the installer running it, the FR-11 mixed-version rules, and the twins table is updated.
- [ ] `hook/README.md`, `INSTALL_HOOK.md` and the user-docs install page say a teammate who only cloned the repo needs just the API key.
- [ ] `s-compat-01` and `s-inst-01` have the steps listed in Test coverage plan; `s-inst-02`, `s-inst-04` and `s-hook-09` are adjusted; the touched scenarios pass on the dev stand.
- [ ] The changelog entry covers both parts, including what changes for existing installs (managers gain prompts and management; all users re-accept the notice once; hook 4.0.0 bootstrap).
- [ ] `npm run scan:shipped` passes.
