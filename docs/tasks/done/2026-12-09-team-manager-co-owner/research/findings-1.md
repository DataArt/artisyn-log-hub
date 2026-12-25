---
type: "Research"
title: "Plan research findings #1"
description: "Codebase research report for the 2026-12-09-team-manager-co-owner implementation plan (audit archive)."
---

# Research findings #1 (2026-12-09)

## Requirements summary

Part A (server/client/docs/tests): in a `restricted` team a manager (`team_members.is_manager`) becomes a co-owner — sees every acknowledged member's sessions with prompts and raw logs, gets full analytics, every owner-only management action (invites, `canInvite`, member add/remove, manager/trainer grant/revoke, team repos, settings/access mode, secret patterns, budgets, retention, export/import, team repo config, tool-monitor config, recompute), and the team secret aggregates + per-person table; it cannot act on the owner's row, transfer ownership or delete the team (403). New `GET /teams/:teamId/invitations`. ADLC trainer stays read-only session reader; UI explains each role in one line; restricted-team disclosure text names owner/managers/trainers; existing acknowledgements stay valid; no migration, API shapes unchanged. Part B (hook 4.0.0): on `SessionStart` the hook creates missing per-user state (`port.json`, `token`, own `repos.json` entry, `bin/`, user-level OTEL keys + `forward.json mode:'none'`) in the current `os.homedir()`, fail-soft and time-budgeted; the installer writes nothing into home; mixed hook versions on one machine must keep working. Owner answers in `open_questions_ru.md`: Q1 = (a) hook writes user-level OTEL keys; Q2 = keep a post-install receiver check (e2e).

## Wireframes

- `members-tab-manager-view.svg`: header "you are a manager (co-owner) of this team"; role column sub-labels MANAGER "co-owner", ADLC TRAINER "session reader"; owner row "sees and manages everything — roles not applicable / only the owner can change or remove this row"; Remove on other managers' rows too; "What each role grants in a restricted team" 4-row table (owner/manager/trainer/member); access-mode card text "Owner, managers and ADLC trainers read everything; analytics and reports go to owner and managers only"; Transfer ownership shown with "Only the team owner can transfer ownership."
- `disclosure-modal-restricted.svg`: four paragraphs (owner / "Managers (co-owners)" / "ADLC trainers (session readers)" / admins get nothing); Accept disabled until checkbox; transparent modal unchanged.
- `secrets-tab-restricted.svg`: Variant A (owner or manager) aggregates + "Owner and managers only — the same aggregates per person" (counts only); Variant B (trainer or plain member) note "team-wide secret findings are shown only to the owner and managers", aggregates route 404.

## Knowledgebase

- `docs/knowledgebase/authorization-and-authentificaiton.md` § Team access modes (lines 604–760): 5-row matrix, 3-state scope table, disclosure gate, "admin grants no data access", masking rule (mask in projection, never in SQL WHERE). Matrix and scope table must shrink to the new model. § "Personal harness bodies are owner-only" refers to the session owner, not the team owner (see gaps).
- `docs/knowledgebase/server-endpoint-map.md`: guards legend (line 39 `admin-or-team-owner`, line 41 `team-owner`), § "Stricter: owner or team owner" (line 69), § "Budgets: owner-or-manager" (line 108, already admits managers), `SecretPatternOwnerGuard` (line 513), retention (line 572).
- `secret-audit.md` (team section), `otel-tabs.md` (line 190 owner+managers), `budgets.md`, `db-tables.md` — update targets per FR-8.
- `db_state.sql:1572` comment on `teams.access_mode` ("restricted = visibility follows is_manager / is_adlc_trainer") stays true → no migration.
- `otel-receiver.md` (§ Port resolution in the hook, § Shared launch — only `otel-ensure-receiver.js` spawns from `bin/`), `hook-installation.md`, `hook-api-versioning.md:284` ("A new hook on a machine where the installer never ran"), `hook-system-overview.md` (fail-open, CommonJS, every Node LTS).
- `twins-and-cross-cutting-rules.md`: rows `repoKey`/`ownerHash` (73), fallback port 25317 (75), "OTEL keys the installer writes" (78, twin `otel-status.js` `ARTISYN_OTEL_KEYS`), "New key the installer writes" (107).
- `algorithms/README.md`: one doc + `docs/algorithm-examples/<name>.json` + one table test; no existing doc covers port resolution/user state (`otel-shared-routing.md` covers routing only) → FR-14's new `hook-user-state-bootstrap` doc/rows/test.
- `.claude/rules/hook.md`, `.claude/rules/installer.md`: bump `version.json`, `npm run build:hooks-installer`, copy into `.artisyn/marketplace/plugins/log-hub-hooks/scripts/` + `.claude-plugin/plugin.json`, installer patch bump, `update-install-instructions` skill.

## Existing patterns

Server — scope resolution (single place)
- `server/src/logs/repositories.service.ts` `resolveTeamScope()` (387–473): the single resolver, 22 callers (budgets, otel, reports, analytics, session list, tool-monitoring, session-logs-access). Changing `visibility` to `team-with-prompts` for `isManager` there is the core of FR-2; `analyticsAllowed = isTeamOwner || isManager` already right.
- `server/src/logs/team-scope.ts`: `TeamVisibilityScope` union + `maskFirstPrompt()`. Removing `'team-no-prompts'` makes tsc flag all consumers: `analytics/active-sessions.service.ts`, `budgets/spend.service.ts`, `otel/otel-facts.reader.ts:445`, `otel/otel-live.reader.ts:365,510`, `repositories.controller.ts:979,3093`, `tool-monitoring.controller.ts:455` (`maskOwnerEmail`), `otel-facts.types.ts:271`.
- `server/src/logs/session-logs-access.ts` `resolveSessionLogsAccess` (101): uses `isTeamOwner` + resolves scope; manager gets 403 today — widen via scope.
- `RepositoriesService.resolveExportVisibleUserIds()` (510) caller-independent, unions owner; `assertRepoOwnerOrTeamOwner()` (275, 6 callers in `repository-export-import.controller.ts`) direct `ownerId !== user.id → 403`.

Server — owner checks to replace with one owner-or-manager helper
- `RepositoriesService.isTeamOwner()` (206) — 7 callers: `getSessionsExportScope` (2335), `recomputeAllSessions` (2387), `getRepoSettings` (`canEditTeamConfig`, 692), `saveTeamConfig` (1088), `ToolMonitorConfigService.buildConfigView` (`canEdit`, 597), `saveLevelConfig`, `resolveSessionLogsAccess`.
- `server/src/logs/team-repo-config.ts` `resolveUserTeamForUrl(..., {ownerOnly})` (50–75): `ownerOnly` branch `eq(teams.ownerId, userId)` → needs `is_manager` join.
- `server/src/common/guards/team-owner.guard.ts` `TeamOwnerGuard`: unknown/non-member 404, member-not-owner 403; sets `request.team`. Used in `teams.controller.ts` on PATCH team, DELETE team, PATCH/DELETE member, transfer, add/unlink/remove repo. New owner-or-manager guard can mirror it; keep `TeamOwnerGuard` for `DELETE :teamId` and `POST :teamId/transfer`.
- `server/src/secrets/secret-pattern-owner.guard.ts` extends `TeamOwnerGuard`, maps 403→404 — re-base on new guard.
- `server/src/common/guards/admin-or-team-owner.guard.ts`: admin OR owner of any team; only on `GET /api/v1/admin/retention`. Client `AppLeftNav.tsx` `isTeamOwner` shows Admin Panel link by the same rule.
- `server/src/teams/teams.service.ts`: `getMembers` (248) `canSeeAcknowledgement` owner-only (managers need it); `updateMember`/`removeMember` (259–320) take no caller, no owner-row protection — controller must pass caller, 403/400 rules here; `leaveTeam` (324) has the exact 400 text; `sendInvitation` (651) owner or `canInvite` else 403; `cancelInvitation` (762) owner-only 403; `listInvitations` (788) invitee/inviter filter — reuse select incl. `hasTrainer` for the new team route; `resolveOrCreateImportTeam` (517) `eq(teams.ownerId, ownerId)` — import-team lookup to widen.
- `server/src/secrets/secret-audit.controller.ts:299` passes `team.ownerId === user.id` to `SecretTeamService.aggregates(teamId, accessMode, isOwner)`, which throws 404 unless `transparent` (`secret-team.service.ts:177`) and returns per-person only when `isOwner` (219).
- Already owner-or-manager models: `budgets/budget-access.service.ts:28` (`teamScope.isTeamOwner || teamScope.isManager`), `budget-notices.service.ts:165–177`.

Client
- `client/src/viewer/tab-ids.ts` `teamWideAccess(team, userId)` (owner || `myIsManager` || not restricted) — the one helper; add sibling `canManageTeam(team, userId)` (owner || `myIsManager`, both modes), fed by `Team.myIsManager` from `GET /teams`.
- Scattered owner gates (`ownerId === user.id` passed as `isOwner`): `pages/teams/TeamDetailPage.tsx` → `tabs/TeamMembersTab.tsx` (roles, remove, disclosure state, access-mode cards; transfer/delete stay owner-only), `tabs/TeamRepositoriesTab.tsx`, `tabs/TeamInvitationsTab.tsx` (Cancel; lists from `fetchMyInvitations` filtered client-side → needs new `fetchTeamInvitations`, key `['team-invitations', teamId]`), `secret-patterns/TeamSecretPatternsSection.tsx`, `pages/repository/secrets/TeamSecretAggregates.tsx` (`enabled: transparent` short-circuit + amber Lock note `secrets-team-restricted`, heading "Team owner only — …"), `TeamsPage.tsx` (role label), `components/AppLeftNav.tsx`.
- Server-computed flags needing no client change: `canEditTeamConfig` (`RepositorySettings.tsx`, `MaintenanceSection`, `ExportPanel`/`ImportPanel`), `config.canEdit` (`MonitoredToolsSettings.tsx`), budgets `canManage`.
- `client/src/viewer/lib/access-mode-copy.ts` holds all role/mode strings: `DISCLOSURE_RESTRICTED_BULLETS`, `ROLE_HELP_ROWS` (rendered by `tabs/members/TeamRoleHelpTable.tsx`), `ACCESS_MODE_TOOLTIP_ANALYTICS`, `ACCESS_MODE_DESCRIPTION.restricted`, `DISCLOSURE_TRANSPARENT_BULLETS` (secret line).
- `TeamMemberRow.tsx`: `ROLE_COLUMNS`, `OWNER_ROLES_NA_LABEL`, checkbox `aria-label` (scenarios use it).
- `components/teams/TeamDisclosureModal.tsx` (unused `hasTrainer` prop), `AccessModeBadge.tsx` (tooltip lists owner+trainer, not managers).
- `PROMPT_HIDDEN_LABEL` renderers for `firstPrompt: null` can stay as fallback.

Tests (Part A)
- Contract registry `server/test/contract/registry/f10…f27`: `actor` + oracle SQL `read` per row (see `F11-list-owner` / `F11-list-member-masked`).
- World-v1 actors: `owner` (2), `member` (3), `manager` (7, T2 manager-only), `trainer` (8, T2 trainer-only); T1 `member` is trainer-only.
- Scenarios: `tests/scenarios/auth/s-team-01..04.spec.ts`, `tests/scenarios/helpers/teams.ts` (`isManager`/`isAdlcTrainer`), `s-otel-01/02`, `s-sess-12`, `secrets/s-secrets-01`; `.claude/skills/big-prod-e2e-test/scripts/run.mjs:547`.

Hook (`hook/.claude/telemetry_tool/`)
- `env-context.js` `resolveOtelPort` (602): `port.json` → shared (+ `port-mismatch` warn); missing → warn `legacy-receiver` + `resolveLegacyOtelPort` (env endpoint → `config.otelReceiverPort` → 25317). Also called from `send-logs-hook.js:869`, `lifecycle-hook.js:270`. Rule (1) helpers: `userScopeLogsEndpointPort` (571, not exported), `OTEL_LOGS_ENDPOINT_RE`, `parseEndpointPort`.
- `user-state.js`: `otelStateDir(homeDir)` resolves home per call; `atomicWriteJson` (tmp+rename, 0o600, dir 0o700); `readOrCreateToken` (`wx`); `readPortFile`, `readRepos`, `readForward`, `repoKey`. No port.json/repos.json writer, no lock helper.
- Lock to reuse: `otel-receiver.js` `acquireUploaderRole`/`isUploaderLockStale`/`isPidAlive` (1439–1608) — body `{pid, startedAt, version}`, stale on dead pid or TTL, re-read before unlink. Simpler sync: `write-telemetry.js` `acquireLock`/`breakStaleLock`, `upload-logs.js` `acquireUploadLock*`.
- Semver: `otel-register.js` `parseVersionParts`/`isOlderVersion` (224–251, not exported); version from `hook-log.js` `getHookVersion()`. Current `version.json` = `3.7.1`.
- Logging: `hook-log.js` `hookLog(..., event)` events `activate|result|error|fail|warn`; once-per-session: `throttle-state.js` `claimSessionWarning(sessionId, key, cwd)`.
- `otel-register.js` `buildReceiverLaunch`/`announceShared` spawn the plugin's own `otel-receiver.js`, not `bin/`. Bootstrap must run before `buildReceiverLaunch` for same-session shared mode.
- Receiver `isAllowedUploader` (3322) accepts `send-logs-hook.js` under `gitRoot` or `<home>/.claude/plugins/`; hook uploader path at `otel-register.js:117`.

Installer (`artisyn-hooks-installer/src/`) — logic the hook must twin
- `install.ts` `resolveSharedOtelPort` (1811) with `user-settings.ts:20-21`: `OTEL_PORT_MIN=25000`, `OTEL_PORT_MAX=65535`, `RANGE=40536`, `PROBE_STEP=7919`, `OTEL_MAX_PROBES=1000`, `origin=randomInt(0,RANGE)`, `shift=randomInt(1000,2001)`, candidate `MIN + ((origin+shift+i*STEP) % RANGE)`; `isPortUsable` = `probeBind` + `probeLoopbackRoundTrip` (3 attempts, 50 ms delay, 2000 ms request timeout); no time budget today.
- `user-state.ts` `upsertRepoEntry` (keeps `installedAt`, drops unknown fields — FR-10.3 forbids that in hook); `writePortFile` `{version:1, port, allocatedAt}`.
- `copyReceiverBin` (1880) + `RECEIVER_BIN_FILES`.
- `otel-env.ts` `OTEL_ENV_KEYS`/`OTEL_TRACE_ENV_KEYS` (also `OTEL_LOGS_EXPORTER`, `OTEL_METRICS_EXPORTER`, `OTEL_LOG_TOOL_DETAILS`, `OTEL_METRIC_EXPORT_INTERVAL=10000`, `CLAUDE_CODE_ENHANCED_TELEMETRY_BETA`, `OTEL_TRACES_EXPORTER` — FR-10.5's list omits these).
- `user-settings.ts` `writeUserSettings` (backup `<settings>.artisyn-bak`), `foreign-otel.ts` `detectForeignOtel`/`writeForwardFile` (shape `{version:1, mode, fingerprint, signals, original, savedAt}`), `managed-settings.ts` (hook twin `managed-settings.js` exists, `OS_POLICY_TIMEOUT_MS=1500`).
- `downgrade-guard.ts` `fetchFreshInstaller` writes `~/.artisyn/installer/<ver>/`; `compareHookVersions` reusable.
- `verifyInstalledReceiver` (2292): handshake helpers take `homeDir` → can run against a temp home and spawn the plugin's `scripts/otel-receiver.js`.
- `--otel-port` (`index.ts:90`) → `repinOtherRepos`; `removeUserOtelState` (3033) uninstall cleanup to keep.

Part B scenarios
- Fake home: `tests/scenarios/helpers/hook-process.ts` (`makeFakeHome`, `fakeHomeEnv`, `writeSharedState`, `installBuiltPlugin`), `helpers/installer.ts` `runInstaller`.
- Frozen hooks: `tests/fixtures/legacy-hooks/{2.28.0, 2.32.3, 3.1.0, 3.4.0}`.
- `s-compat-01` steps 14–15 (~line 760).

## Open gaps

1. `harness-viewer-projection.ts` `isOwner` (listed in FR-4) is the session owner, not team owner (FR-23 privacy rule: personal skill bodies/MCP args hidden even from the team owner). Widening to managers would expose data the owner cannot see — likely drop from FR-4.
2. `user-docs/data-collection-notice.md:26` says managers' view hides prompts; the notice is consent-hashed (`client/src/viewer/lib/notice-hash.ts`, FNV-1a), so any edit re-asks every user app-wide — conflicts with FR-6 "no re-acknowledgement", but unchanged it is a false privacy statement. Owner decision.
3. World-v1 has no trainer+manager row, though FR-7a/AC-7a assume it; adding one shifts ids/rows; mutation rows need a disposable target member; `f11-team-members.ts` says `disclosureAcknowledgedAt` "shown to the team owner and to admins only".
4. No user-docs page describes team roles/access modes (scattered: `session-list.md:67,79`, `otel-tab.md:44,108,218`, `budgets.md`, `responsibility-matrix.md:76`, `component-reference.md:70`) — FR-8 needs a page/section + `nav.json` entry.
5. `AdminOrTeamOwnerGuard` is team-less ("owner of any team") — decide "or manager of any team" for guard and `AppLeftNav` Admin Panel link.
6. `removeMember`/`updateMember` take no caller, no owner-row protection — new logic; guard split to design.
7. Part B: installer still writes `log-hub.local.json` `otelReceiverPort` and `.claude/settings.local.json` OTEL endpoints from the port; hooks ≤ 2.29 and legacy fallback read `otelReceiverPort`; per-home ports make a per-repo value possibly wrong.
8. Proxy mode has no writer under FR-15 as written; hook lacks JS twins of `detectForeignOtel`, `computeFingerprint`, `prepareTakeover`, `mergeUserOtelEnv`; s-inst-04 P/K/R/U steps depend on installer home writes.
9. FR-15 names `--otel-forward proxy|keep|replace|none`; real flag is `--otel-existing=proxy|keep|replace` (no `none`).
10. `claude plugin marketplace add` / `install --scope project` (`install.ts:704`) likely writes under `~/.claude/plugins/`; scenarios use a fake `claude`.
11. `otel-endpoint-check.js` reads settings files, not live env; bootstrap writing user keys before `checkOtelEndpoints` (`lifecycle-hook.js:261-274`) would wrongly suppress the first session's missing-OTEL warning; `otel-status.js` similar.
12. No `info` event in `hookLog`.
13. Port-probe budget: one `isPortUsable` can take 3×2 s → needs deadline. Race on `repos.json`: older installer's `upsertRepoEntry` takes no lock and drops unknown fields.
14. Breaking tests: `s-hook-09` step 13 (no `port.json` ⇒ legacy, 2 s idle → becomes shared, `SHARED_IDLE_TIMEOUT_MS=600000`); `s-inst-01` steps 4, 6b, 6d, 6e, 8a/b, 14, 15, 17, 18, 19 (line 834 asserts `~/.artisyn/installer/99.0.1/...`); `s-inst-02:133`; `docker-dev/provision.mjs` also writes `port.json` (`SANDBOX_OTEL_PORT=25317`).
15. AC-12: build (`ensureInstallerVersionTracksHook`) bumps only installer patch (`artisyn-hooks-installer/package.json` 1.1.14) — check AC-12 against `bundledHookVersion`. New hook modules go into `HOOK_JS_FILES` in `scripts/build-hooks-installer.js`.
