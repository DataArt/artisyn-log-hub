---
type: "Reference"
title: "Twins Registry and Cross-Cutting Rules"
description: "Every rule, constant or list that lives in more than one package (server, client, hook, installer, packages) with each copy's file and the test that pins them, plus one-line cross-cutting rules (env vars, lazy chunks, installer-written keys, background jobs, Workflow status) with their reason and owning article."
tags:
  - twins
  - invariants
  - backward-compatibility
generated: { by: "claude-code", at: "2026-12-25T15:30:00+04:00" }
---

# Twins Registry and Cross-Cutting Rules

Read before changing any constant, regex, list or rule that may also exist in another package, and
before adding an env var, a lazy chunk, a hook-written setting, a background job or a Workflow
status rule.

## Why twins exist and why they bite

`client/`, `server/`, `hook/` and `artisyn-hooks-installer/` share no runtime code except the
repo-local packages ([repo-local-packages.md](repo-local-packages.md)). The hook is plain CommonJS
on every Node LTS with built-ins only, so it cannot import a package; the OTEL receiver scripts
cannot even `require` each other ([otel-receiver.md](otel-receiver.md)). So some logic is copied by
hand, marked in code with `Twin:`, `mirrors`, `Hand-port of` or `keep in sync`.

A hook copy is the dangerous one: the hook runs on users' machines and is upgraded late. A change to
the server copy is live at once, while installed hooks keep the old rule for weeks. Change the hook
copy in the same task, bump the hook version, and make the server tolerate the old hook's output
([hook-api-versioning.md](hook-api-versioning.md)).

To find copies not listed here: `grep -rnE "Twins?:|keep in sync|Hand-port|mirrors \`"` over
`server/src`, `client/src`, `hook/.claude/telemetry_tool`, `artisyn-hooks-installer/src`.

## Twins registry

"Doc" is the algorithm doc whose examples table drives the test; its "Twins" field lists the exact
known differences between copies.

### Server ↔ hook (hook ports of server logic)

| Logic / value | Copies | Test that pins them |
|---|---|---|
| Cost formula (per-call tiers, cache, fast mode) | `packages/pricing/src/cost.ts` (server + client); hook `post-turn-analysis-worker.js` (`computeLocalSessionCost`, `pickCallRates`) | Doc [cost-formula](algorithms/cost-formula.md); `hook/.claude/telemetry_tool/__tests__/cost-formula.algo.test.js` |
| `FAST_MODE_MULTIPLIER` | `packages/pricing/src/cost.ts`; hook `post-turn-analysis-worker.js` | via the cost-formula rows only |
| Work time | `server/src/logs/claude-extractor.ts` (`computeWorkTime`); hook `post-turn-analysis-worker.js` (`deriveWorkTimeMs`). The client's per-turn work time is a different algorithm | Doc [work-time](algorithms/work-time.md); `claude-extractor.algo.spec.ts`, `__tests__/work-time.algo.test.js` |
| Rejection markers and tool outcome | `server/src/logs/tool-stats.ts` (`REJECTION_MARKERS`, `classifyToolOutcome`); hook `post-turn-analysis-worker.js` (hand-port, third copy, see client row below). Since hook 2.31.2 the hook copy follows the server: the background-MCP rule (`background.status` null → `unresolved`, `completed` → `success`, other → `failure`) first, then `interrupted`, `toolDenialKind` → `unresolved`, and the rejection marker only on `is_error` results | **none** for the hook copy (pinning it to `tool-call-outcome.json` is task `2026-11-03-pin-twins-with-tests`) |
| Background-MCP join (`BACKGROUND_ACK_RE`, `matchBackgroundAckTaskId`, `isBackgroundCandidate`, `collectBackgroundTaskNotifications`) | `server/src/logs/background-mcp.ts` (source of truth; reuses `parseTaskNotification` from `workflow-extractor.ts`); client `client/.../session-log/background-mcp.ts` (own tag parser, `QueueOperationLine` guard); hook `post-turn-analysis-worker.js` (plain-JS port, used by `deriveToolUsage`). Rules: [tool-monitoring.md](tool-monitoring.md) § "Background MCP calls" | Scenario fixtures `tests/scenarios/fixtures/bg-mcp/` (server + client); **none** for the hook copy |
| `KNOWN_TOP_LEVEL_DIRS`, `normaliseFilePath`, `classifyFile`, `computeToolResultBytes`, file stats by category | `server/src/logs/claude-extractor.ts`; hook `post-turn-analysis-worker.js` | **none** |
| Patch line counts (`countPatchLines`) | `server/src/logs/tool-stats.ts` (source of truth); hook `edit-result-counts.js` (`deriveEditResultCounts`) | **none**. The shared fixture `tests/fixtures/patch-line-counts.json` the hook comment names is run by no test today |
| Edit/Write tool name list | `server/src/logs/edit-tools.ts` (`EDIT_WRITE_TOOL_NAMES`); hook `edit-result-counts.js` | **none** |
| Tool-monitor name validation, denylist, capture limits | `packages/tool-monitor/` (server); hook `tool-wrap-names.js` | Doc [tool-monitor-name-validation](algorithms/tool-monitor-name-validation.md); both run every row |
| Transcript binary stub (payload rule, stub shape, PNG/JPEG dimension decoder, `JPEG_SCAN_MAX_B64_CHARS`, stub reader) | `packages/binary-stub/` (server and client); hook `binary-stub.js` (+ `stripNdjsonBinary`) | Doc [transcript-binary-stub](algorithms/transcript-binary-stub.md); server runs every non-`only: hook` row, hook runs every row |

### Server ↔ client

| Logic / value | Copies | Test that pins them |
|---|---|---|
| Tool outcome (`classifyToolOutcome`, markers, `MAX_RESULT_TEXT_SCAN`) | `client/.../session-log/tool-outcome.ts`; `server/src/logs/tool-stats.ts` | Doc [tool-call-outcome](algorithms/tool-call-outcome.md); both sides |
| Prompt qualification (`isQualifyingUserEvent` ↔ `isNonQualifyingPromptContent`) | `client/.../session-log/log-parser.ts`; `server/src/logs/claude-extractor.ts` | golden sessions only |
| Commit / PR counters (`countCommits(command, shell = 'bash')`, `countPullRequests(command, shell = 'bash')`, `INVOCATION_START`, `PS_INVOCATION_START`, `PS_TOOL_SUFFIX`, `GIT_GLOBAL_FLAGS`) and the gate "count when `shellOfTool(name) !== null`, passing that shell" | `server/src/logs/tool-stats.ts` (counters) + `claude-extractor.ts` (`shellInvocationsOf`, `countShellInvocations` — ingest and the shell-figures backfill); client `client/.../session-log/usage/session-usage-derive.ts`. Both count Bash **and PowerShell** calls; `'bash'` keeps the original anchor, `'powershell'` uses `(?:^\|[\n;&\|{(])\s*(?:&\s*)?['"]?` and allows `(?:\.exe)?['"]?` after `git` / `gh` (`{ git commit }`, `(git commit)`, `& "git.exe" commit`) | scenario `@S-SESS-14` (session Usage counters vs `/analytics/productivity`); no algorithm doc |
| Default file categories, path normalisation | `client/.../session-log/log-parser.ts` (`DEFAULT_REPO_CONFIG`); `server/src/logs/claude-extractor.ts` (`DEFAULT_FILE_CATEGORIES`, `normaliseFilePath`) | **none** |
| Deferred-tools detection | `client/.../session-log/log-parser.ts`; `server/src/logs/turn-walk.ts` (port) | **none** |
| Cache-read ratio and its aggregate | `server/src/logs/cache-ratio.sql.ts`; `client/src/viewer/lib/format.ts`, `client/.../analytics/cache-ratio-aggregate.ts` | Doc [cache-ratio-and-causes](algorithms/cache-ratio-and-causes.md) |
| Change-surface band (`BAND_ZONES`); file merge | server `change-surface-metrics.ts` / `change-surface.service.ts` (`mergeFileRows`); `client/src/viewer/lib/change-surface-ui.ts` | Doc [change-surface-concentration](algorithms/change-surface-concentration.md) |
| SemVer helpers (`parseVersion`, `compareVersions`, `maxVersion`) | `server/src/common/semver.ts`; `client/src/viewer/lib/semver.ts` | **none** (the "same case table" the header claims has no test file) |
| Cost-mismatch tolerance | **Shared code, not a twin**: `COST_MISMATCH_TOLERANCE_USD` / `_RATIO` and `costMismatch` live once in `packages/pricing/src/mismatch.ts` (`@loghub/pricing`); the server (`costBreakdown.mismatch`) and the client (OTEL-coverage verdict) import that one function. Only prose still repeats the numbers: the tooltip text in `client/src/viewer/components/CostReconciliation.tsx` and the comment in `client/src/models/repositories.ts` | Doc [otel-cost-selection](algorithms/otel-cost-selection.md) rows run the package export; the prose has **no test** and drifted once (53d1634) |
| Realtime stale threshold (FR-7 of 2026-12-10 otel-loss-waf-heal) | **Cross-cutting rule, not a twin**: client `OTEL_REALTIME_STALE_MS` (24 h, `client/.../otel/otel.constants.ts`, used by `isRealtimeStale` in `OtelRealtimeNotice.tsx`) equals the hook's `BLOCKED_BACKOFF_CAP_MS` (`hook/.claude/telemetry_tool/otel-blocked.js`): past it an ended session's unconfirmed realtime calls no longer read "may still change". Change both together | **none** (scenario `s-otel-01` checks the notice at > 24 h and 15 min) |
| Response types | server `*.types.ts`; client `client/src/models/*.ts` | contract registry for shape only; see [server-endpoint-map.md](server-endpoint-map.md) |
| Session-list flags | `server/src/logs/session-list-flags.ts`; startup backfill SQL `server/src/database/backfill-session-list-flags.ts`; Workflow predicate in `workflow-extractor.ts` | Doc [session-list-flags](algorithms/session-list-flags.md) |

### Hook ↔ installer, and hook-internal OTEL copies

| Logic / value | Copies | Test that pins them |
|---|---|---|
| `repoKey`, `ownerHash`, `REPO_ATTR_KEY` | hook `user-state.js`, `otel-receiver.js`, `otel-ensure-receiver.js`; installer `user-state.ts`, `otel-env.ts` | end to end only (`@S-HOOK-07`, `@S-INST-01`) |
| `SHARED_IDLE_TIMEOUT_MS`, `REGISTER_CONTRACT`, `DEFAULT_MAX_BODY_BYTES`, hello HMAC proof, hello / session-status timeouts | hook `otel-receiver.js`, `otel-register.js`, `otel-ensure-receiver.js`; installer `otel-handshake.ts` | end to end only (`@S-HOOK-07`) |
| Fallback OTEL port 25317 | hook `env-context.js` (`OTEL_FALLBACK_PORT`), `otel-receiver.js` (`DEFAULT_PORT`), `user-state-bootstrap.js` (`OTEL_FALLBACK_PORT`); installer `install.ts` (`OTEL_FALLBACK_PORT_INSTALLER`) | **none** |
| Per-user state writers (hook `4.0.0`+): port allocation (`[25000, 65535]`, step 7919, 1000 probes, bind + round-trip probe), `port.json`, `repos.json` upsert, `bin/` copy, user OTEL keys merge, `forward.json`, DD-21 entry; since hook `4.1.0` also `receiver-replace.json` (`claimReceiverReplace` / `recordReceiverReplaceResult`, called by `otel-register.js`, under `.bootstrap.lock`) | **one copy only**: hook `user-state-bootstrap.js`, `user-otel-settings.js`. The installer's TS writers (`resolveSharedOtelPort`, `upsertRepoEntry`, `mergeUserOtelEnv`, the takeover code) were deleted; the installer runs the bootstrap CLI (`--installer`) | Doc [hook-user-state-bootstrap](algorithms/hook-user-state-bootstrap.md) (pure decisions); end to end `@S-INST-01`, `@S-COMPAT-01` |
| Read-only and uninstall overlaps left after 4.0.0: `isArtisynOwnedOtelValue`, `OTEL_LOOPBACK_ENDPOINT_RE`, `OTEL_PORT_MIN/MAX`, `validateUserSettingsShape`, `userSettingsBackupPath` (`.artisyn-bak`), `USER_ENSURE_HOOK_MARKER` / `hooksHaveUserEnsureHook`, `detectForeignOtel` / `computeFingerprint` / `toForwardFile`, `FOREIGN_RELATED_KEYS`, `EXISTING_CHOICES`, `OTEL_ENV_KEYS` / `OTEL_TRACE_ENV_KEYS`, `readPortFile` / `readRepos` / `readForward` | hook `user-otel-settings.js`, `user-state.js`; installer `user-settings.ts` (uninstall: backup, shape check, `removeUserEnsureHook`), `foreign-otel.ts` (read-only detection and prompt, `restoreUserOtel` for uninstall), `otel-env.ts`, `user-state.ts` (readers, `removeRepoEntry`) | end to end only (`@S-INST-01`, `@S-INST-02`, `@S-INST-04`); the installer's detection must find the same collector the hook's installer mode then applies the choice to |
| Receiver shutdown sequence (`stopReceiverAndWait`, including the `sendShutdown` callback that replaces the unauthenticated shutdown — the shared receiver needs the authenticated one: hook `otel-register.js` `replaceOlderSharedReceiver`, hook 4.1.0; installer `stopSharedReceiver`) | hook `otel-restart.js`; installer `otel-restart.ts` | **none** |
| `Read` deny-rule shapes (hook `4.1.0`+): the writer builds `Read(~/.artisyn/otel/registry.json)` and `Read(//<posix keyPath>)` (Windows drive `D:\x` → `d/x`); since hook `5.3.0` also both places of the token file `log-hub-pat.local` (`PAT_FILE_NAME`): `Read(~/.artisyn/log-hub-pat.local)` and the one next to `keyPath`; the uninstall matcher accepts exactly these four shapes, for any repo path — a writer change that the matcher does not accept leaves rules behind after uninstall | hook `user-state-bootstrap.js` (`DENY_REGISTRY_READ_RULE`, `DENY_HOME_PAT_READ_RULE`, `PAT_FILE_NAME`, `denyRuleStrings`, `mergeDenyReadRules`); installer `install.ts` (`isInstallerDenyRule`, `PAT_FILE_NAME`, `stripInstallerDenyRules`) | Doc [hook-user-state-bootstrap](algorithms/hook-user-state-bootstrap.md) kind `deny` (hook side); end to end `@S-INST-01` (install writes them), `@S-INST-04` (uninstall removes them, user rules kept) |
| Per-user state file names, incl. `receiver-replace.json` (hook `4.1.0`+) | hook `user-state.js` (`STATE_FILE_NAMES`); installer `user-state.ts` (`STATE_FILE_NAMES`), `install.ts` (`STATE_FILES_TO_REMOVE`, removed by the last uninstall) | end to end only (`@S-INST-04`: the last uninstall leaves no Log Hub file in `~/.artisyn/otel/`) |
| Managed-settings read, `OS_POLICY_TIMEOUT_MS` | hook `managed-settings.js`; installer `managed-settings.ts` | **none** |
| OTEL keys the installer writes | installer `otel-env.ts` (`OTEL_ENV_KEYS`, `OTEL_TRACE_ENV_KEYS`); hook `otel-status.js` (`ARTISYN_OTEL_KEYS`, `PER_REPO_KEYS`) | Doc [otel-status-reason](algorithms/otel-status-reason.md) (hook side only) |
| Upload-queue rules: `buildJobName` (the receiver builds the name of a re-queued `failed/` job), `parseJobName`, `JOB_EXIT`, `isHeartbeatFresh`, `backoffMs`, `isClaimStale` and the shared constants (dir / file names, `UPLOAD_QUEUE_CAPABILITY`, `UPLOAD_CONTRACT`, `JOB_SCHEMA`, `HEARTBEAT_STALE_MS`, `JOB_RUN_TIMEOUT_MS`) — hook `3.0.0`+ | hook `upload-queue.js`; standalone copy in `otel-receiver.js` (the receiver never `require`s a hook module) | Doc [upload-job-queue](algorithms/upload-job-queue.md); `__tests__/upload-job-queue.algo.test.js` runs the rows on both exports |
| Job listing order (DD-3), the receiver's pre-spawn validation (a subset of `validateJob`), the `failed/` record (`moveJobToFailed`: the job plus `failedAt` ISO and `failedReason`, atomic, `0o600`) | hook `upload-queue.js`; `otel-receiver.js` | end to end only (`@S-HOOK-07`) |
| Node.js version check: `NODE_PATCHED_MINIMUMS`, `NODE_ADVISORY`, `classifyNodeVersion`, the warning text, `ARTISYN_NODE_VERSION_OVERRIDE` | hook `node-version-check.js` (plus the per-day throttle); installer `node-version.ts` (no throttle) | Doc [node-version-check](algorithms/node-version-check.md) names both; rows run on the hook copy only (the TS copy is not pinned). Update both on each Node.js security release |

All hook paths are under `hook/.claude/telemetry_tool/`; installer paths under
`artisyn-hooks-installer/src/`.

### Server ↔ client ↔ VS Code extension

| Logic / value | Copies | Test that pins them |
|---|---|---|
| VS Code sign-in paste redirect `urn:loghub:paste` and the frame token messages `{source: 'loghub', type: 'auth-request'}` / `{source: 'loghub-host', type: 'auth', token}` (2026-12-19 vscode-extension FR-12) | server `server/src/vscode-auth/vscode-auth.util.ts` (`PASTE_REDIRECT`); client `viewer/pages/vscode-authorize/VscodeAuthorizePage.tsx` (`PASTE_REDIRECT`), `viewer/lib/embed-mode.ts` (`installBearer`, `parseHostAuth`); extension `src/remote-auth.ts` (`PASTE_REDIRECT`), `src/webview/frame-host.ts` (`isAuthRequest`) | scenario `@S-AUTH-07` step 6 (server side); live check of the extension against a remote Log Hub |
| VS Code sign-in redirect allow-list: a loopback `http` URL with a port, `<editor scheme>://tsyplakov-labs.artisyn-log-hub/…` (vscode, vscode-insiders, vscodium, cursor, windsurf) or the paste marker; no userinfo or fragment (2026-12-19 vscode-extension FR-12) | server `server/src/vscode-auth/vscode-auth.util.ts` (`isAllowedRedirect`, `EDITOR_SCHEMES`, `EXTENSION_AUTHORITY`); client `viewer/pages/vscode-authorize/VscodeAuthorizePage.tsx` (`isAllowedRedirect`: Cancel navigates without the server, so the page refuses a foreign redirect itself) | `@S-AUTH-07` step 6 (server refuses a foreign redirect); `@TOUR-03` screen `vscode.authorize` (page shows no Allow for one) |
| Session path opened in the VS Code panel: `/repos/<id>?session=<encoded sid>&panes=0` (2026-12-19 vscode-extension) | client `viewer/pages/repository/EmbedSessionsPage.tsx` (`embedSessionPath`); extension `src/view-sessions.ts` (`sessionPath`) | scenario `@S-VSC-01` step "Sessions" (a click in the list opens that path in the panel) |
| Mode 1 identity hint header name `X-LogHub-Identify-As` (2026-12-19 vscode-extension) | server `server/src/auth/identify-hint.middleware.ts` (`IDENTIFY_AS_HEADER`, honoured by `IdentifyHintMiddleware`, skipped-fallback check in `AutoIdentifyGuard`); client embed mode's boot-time `fetch` wrapper (`?embed=vscode&as=<email>`); scenario `tests/scenarios/auth/s-auth-07.spec.ts` | scenario `@S-AUTH-07` steps 2d / 2e (server side) |
| Folder → raw repo value: the `origin` remote, else the first remote, with `user[:password]@` stripped; with no remote the main repo root from `git rev-parse --git-common-dir` (a linked worktree resolves to the main checkout). The server then applies the ingest identity rule (`isRawLocalPath` → `toLocalRepoIdentity(email, raw)`, else `normalizeRepoUrl`) in `GET /api/v1/repositories/lookup` | hook `git-context.js` (`getGitContext`: `remote \|\| root`, `stripRemoteUserinfo`); the VS Code extension's `vscode-extension/src/git.ts` (`rawRepoValue`, `stripRemoteUserinfo`; Connect and "View Claude Sessions") | contract rows `F14-lookup*` (server side); **none** pins the hook and extension copies to each other |

### Personal access tokens (server ↔ client ↔ hook)

| Logic / value | Copies | Test that pins them |
|---|---|---|
| Token prefix `lhp_` | server `server/src/pat/pat-token.ts` (`PAT_PREFIX`, `PAT_AUTHORIZATION`); hook `pat-connect.js` (`PAT_RE`: a looser check, so that nothing else is sent to the server) | scenario `@S-INST-02` (the helper against a real server) |
| Capability `pat-1` and `pat.enabled` of `GET /health/version` | server `server/src/health/health.controller.ts`; hook `pat-connect.js` (`PAT_CAPABILITY`, `readServerState`) | contract row `F01-health-version`; `@S-INST-02` |
| 401 codes `pat_*` | server `server/src/pat/pat-auth.service.ts` (`PatRefusal`); the skill's table in `hook/skills/loghub-api/SKILL.md`; `user-docs/access-tokens.md`. The helper passes any code of that shape on | **none** for the prose |
| Addresses the installed hook links to: `#/api-reference`, `#/api-keys?tab=access-tokens`, `/openapi/v1.json`, `GET /api/v1/sessions/retention-days` | client `app-routes.ts`, `tab-ids.ts`; `scripts/openapi/generate-openapi.js`; server `sessions.controller.ts`; hook `pat-connect.js` (`runStatus`, `CHECK_PATH`). Never rename or remove them: old hooks stay installed | `@S-INST-02` |
| Effective expiry of a token | `server/src/pat/pat-lifetime.ts`: `effectivePatExpiry` (TypeScript, per request and in the lists) and `isPatExpiredSql` (SQL, admin filter and retention) | scenarios `@S-KEY-01`, `@S-SLIFE-08` |
| Response types | server `pat/pat-tokens.service.ts`, `pat-admin.controller.ts`, `pat-usage-report.service.ts`; client `client/src/models/personal-access-tokens.ts` | contract registry for shape only |

The API reference is **not** a twin: `npm run build:openapi` generates it from the handlers
([public-api.md](public-api.md)).

### Log Hub server ↔ M2M token generator

`m2m/` is a package of its own: its generator is bundled into one file for the release zip.

| Logic / value | Copies | Test that pins them |
|---|---|---|
| M2M token `lhm_<id>-<partA>-<partB>` and hash value `v1.<id>.<salt>.<sha3-256>.<base64url PHC>`, incl. the argon2id parameters `m=19,t=2,p=1` (those of `API_KEY_ARGON2_OPTIONS`) and the hash input salt + part B | writer `m2m/src/generate-token.mjs`; reader `server/src/m2m/m2m-token.ts` (`TOKEN`, `HASH_VALUE`, `PART_A_PHC`), `server/src/api-keys/api-key.util.ts` (`partBMatches`). The parser accepts only these parameters, so a change needs a new version prefix: installed hash values must keep working | scenario `@S-M2M-01` (the real generator against a real server) |
| M2M routes, fields and error codes | `server/src/m2m/`; the prose API reference in `m2m/README.md`. Within `v1` only additions are allowed | contract family `f28` for the server; **none** for the prose |
| Disclosure texts of the two access modes | `client/src/viewer/lib/access-mode-copy.ts`; `m2m/README.md` § "Consent is the platform's responsibility" | **none** |

### Log Hub server ↔ Work Hub (Rust ports)

Work Hub ([work-hub.md](work-hub.md)) shares no code with Log Hub; its auth rules are hand-ports
in Rust that must pass the Log Hub doc's rows unchanged. The rows' `NODE_ENV` is Work Hub's
`WORK_HUB_ENV`. A rule change in either copy changes the doc rows, so both tests go red together.

| Logic / value | Copies | Test that pins them |
|---|---|---|
| Password policy | `server/src/auth/utils/password-policy.ts`; `work-hub/server/src/auth/password_policy.rs` | Doc [password-policy](algorithms/password-policy.md); jest and `cargo test --test algo` (`npm run test:algo` from `work-hub/`) |
| Login backoff | `server/src/auth/login-backoff.service.ts`; `work-hub/server/src/auth/backoff.rs` | Doc [login-backoff](algorithms/login-backoff.md); both |
| Auth startup validation (incl. the `strict-managed` and `cognito-oauth` rules, which Work Hub checks and then refuses the mode with "not supported by Work Hub yet") | `server/src/auth/config/auth-startup-validation.ts`; `work-hub/server/src/auth/startup.rs` | Doc [auth-startup-config](algorithms/auth-startup-config.md); both, except the `M2M_TOKEN_HASHES` rows (`"only": "server"`: Work Hub has no M2M API) |
| Local-request detection, container gateway | `server/src/auth/utils/localhost.util.ts`, `container-gateway.util.ts`; `work-hub/server/src/auth/local_request.rs` | Doc [local-request-detection](algorithms/local-request-detection.md); both |

## Cross-cutting rules

- **New server env var** → add a commented line to `release-template/.env.example`; the release
  compose needs no edit because `app` has `env_file: .env`. Never add an `environment:` entry
  without a default: it overrides `.env` and an unset `${VAR}` blanks it. See
  [deployment-auth-mode.md](deployment-auth-mode.md).
- **New lazy page or tab** → join an existing lazy-group barrel (e.g. `session-tabs-lazy-group.ts`),
  never a new `import()`: budget about 8 chunks, never more than 10. See
  [client-routing-and-layout.md](client-routing-and-layout.md) § "Code splitting".
- **New key the installer (or, since hook 4.0.0, the hook's bootstrap) writes** into a Claude Code settings file → `otel-status.js` must accept it
  in the scope where the installer puts it, or every user gets a false warning (per-repo keys in
  `settings.local.json` are legitimately project-only). See
  [algorithms/otel-status-reason.md](algorithms/otel-status-reason.md),
  [hook-installation.md](hook-installation.md).
- **New background job or queue** → a queue table claimed with `FOR UPDATE SKIP LOCKED` by every
  cluster worker, a lease that returns lapsed `processing` rows, transient-error retry. Copy
  [upload-queue.md](upload-queue.md); other users of the pattern are listed in
  [db-tables.md](db-tables.md) (`otel_reclass_queue`, `team_repo_recompute_queue`,
  `team_session_rules_queue`).
- **New read that shows a team sessions** → `teamSessionFilterSql` with the root session and the
  repository, before any "own session" shortcut or one-repository-per-session pick. See
  [team-session-rules.md](team-session-rules.md) § "Adding a team read".
- **New list or analytics read** → read derived per-session tables, never stored transcripts
  (`log_blocks`); add it to the perf `-heavy` scenarios. See
  [server-conventions.md](server-conventions.md) § "Gotchas".
- **A twin changed** → change every copy above in the same task; a hook copy also needs a hook
  version bump and `npm run build:hooks-installer` (`.claude/rules/hook.md`).
- **Workflow status** (`server/src/logs/workflow-extractor.ts`): a `Workflow` call that Claude Code
  rejects before launch has an `is_error` `tool_result` and never gets a `<task-notification>`, so
  its status must come from that `tool_result` (`failed`), not only from a notification, or it stays
  `running` forever. A run launched by `scriptPath` has no `name` input: its name comes from
  `toolUseResult.workflowName`, else the script file name (de74b97, `@S-SESS-03` step 8c).
