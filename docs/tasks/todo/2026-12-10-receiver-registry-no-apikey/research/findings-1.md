---
type: "Research"
title: "Plan Research Findings 1"
description: "Codebase research report gathered by /adlc-lh:plan-deep for the receiver-registry-without-the-API-key plan (audit archive)."
---

Research is done; nothing in the repo was changed. Two findings shape the plan most. In a linked worktree the key file sits under the main checkout, not the worktree, so the `Read` deny rule has to be an absolute `//…` path. And the previous release's hook (4.0.0) has no frozen fixture yet, so it has to be frozen before the compatibility steps can be written.

## Requirements summary

Bug GH-228. The shared OTEL receiver persists `realtime.apiKey` in plain text in `~/.artisyn/otel/registry.json`, an agent read that file, and the key ended up in an uploaded transcript. The fix has four parts:

- **Registry (FR-1, FR-4):** the realtime target gets `keyPath`, the absolute path of `<resolveInstalledRoot(cwd)>/.artisyn/config/log-hub.local.json`. The persisted `apiKey` is always `""`. For a register from an old hook, the key it sent is kept in memory only and a `keyPath` derived from `gitRoot` is persisted (`keySource: 'register' | 'keyPath'`). Old-format registry files load as before and are rewritten without the key at the next persist.
- **Key lookup (FR-2, FR-3):** the receiver reads the key from the `keyPath` file plus its sibling `log-hub.json`, with today's merge rules (local wins, `requireHttps` from the local file only). The result is cached per path and file signature. If the file is missing or broken, that channel sends no realtime, `receiver.log` gets one line, and realtime resumes by itself once the file is good again. Every register overwrites `keyPath`, so a moved repo is picked up.
- **Compatibility (FR-5):** old hook with new receiver, new hook (which no longer sends `apiKey`) with old receiver, legacy mode, and the key only in `log-hub.json` must all keep working. No server change and no register-contract bump.
- **Deny rules (FR-6):** two `Read(...)` deny rules, for `log-hub.local.json` and `~/.artisyn/otel/registry.json`, go into `.claude/settings.local.json` only. The installer writes them; the hook re-adds them on every `SessionStart` in the project Claude Code loaded (`CLAUDE_PROJECT_DIR`); uninstall removes exactly those two. A broken settings file is left byte-for-byte unchanged.
- **Receiver replacement (FR-8):** a shared receiver older than the hook is stopped (authenticated shutdown) and replaced, at install, at `SessionStart` and at the `UserPromptSubmit` re-arm. It is throttled per OS user (60 s) through an atomic state file. After 3 failed replacements of the same old version it stops trying until the hook version changes. The wait is capped at 90 s, and the hook entries get an explicit `timeout` above that.
- **Docs (FR-7):** the KB, `INSTALL_HOOK.md` and the shipped user docs are updated and the in-app help rebuilt. The hook version goes up a MINOR step.

## Wireframes

None referenced.

## Knowledgebase

- `docs/knowledgebase/otel-receiver.md`
  - The per-user state table (line 74) and "Register contract 1" (`realtime:{enabled, serverUrl, apiKey, intervalMs}`) need updating.
  - So does "Uploads, realtime … per repo": it says `readRealtimeTarget` is legacy-only.
  - Lines 171 and 545–553 say a hook never restarts a shared receiver, and the only deliberate stops are `--restart-otel-receiver` and the last uninstall. FR-8 reverses this.
- `docs/knowledgebase/technical-design-principles.md`: "upgrade forward". Replace older processes, rewrite state into the current format, merge settings, never downgrade, fail open, stay bounded. It already cites this task's registry key and deny rules as examples.
- `docs/knowledgebase/hook-api-versioning.md`
  - § "Hook ↔ OTEL receiver / Shared mode" says a shared receiver is never stopped, killed or restarted by a hook, and new behaviour is announced through a capability string. FR-8 changes the first rule; `keyPath` follows the additive-field rule.
  - The "Hook-side behaviour history" table needs a row for the new version.
- `docs/knowledgebase/hook-installation.md`: § "Per-user state: `~/.artisyn/`" (line 488), § "The `.claude/settings.local.json` `env` block" (line 520) and the Uninstall section (line 190).
- `docs/knowledgebase/twins-and-cross-cutting-rules.md`
  - Row "Receiver shutdown sequence": hook `otel-restart.js` ↔ installer `otel-restart.ts`, with no test. FR-8 adds `sendShutdown` to the JS copy.
  - Row "Per-user state writers": one copy only, in `user-state-bootstrap.js`.
  - Rule: when a twin changes, change every copy and bump the hook version.
- `docs/knowledgebase/algorithms/otel-shared-routing.md` and its rows `docs/algorithm-examples/otel-shared-routing.json`: the `register` kind runs `validateRegisterPayload` (which includes `normalizeRealtime`). `keyPath` acceptance and dropping `apiKey` go here as rows.
- `docs/knowledgebase/algorithms/hook-user-state-bootstrap.md` and its rows file: pure decisions, e.g. `decideSessionSettingsWrite` and `binUpgradeDecision` (never downgrade). A pure "add deny rule" or "replace receiver" decision could become a new `kind` here.
- `docs/knowledgebase/algorithms/otel-realtime-backoff.md`: unaffected; listed only for the test file `otel-realtime.algo.test.js`.
- `docs/knowledgebase/test/scenarios.md` and `tests/fixtures/legacy-hooks/README.md`: frozen hooks are never edited; add one with `node scripts/scenarios/freeze-legacy-hook.mjs --commit <sha> --label <ver>`.

## Existing patterns

**Hook: building the register payload** (`hook/.claude/telemetry_tool/otel-register.js`)
- `buildRealtimeTarget(config)` (line 149) copies `apiKey` into the payload. `buildRegistrationPayload` (line 182) builds the body.
- `announceShared` (line 698) does hello, spawns only when nothing answers, then registers.
- `sharedHandshake` returns `receiverVersion` from hello. `sharedAuthedPost(port, hs, SHUTDOWN_PATH, {})` is ready to use for the authenticated shutdown.
- `isOlderVersion` (line 239) returns false for an unknown version.
- `helloAfterSpawn` retries hello for `SPAWN_HELLO_RETRY_MS` (2 s); FR-8 needs a 90 s variant.
- The legacy restart in `handleRegisterResponse` (lines 315–348) is the template: older check → throttle → warn → `stopReceiverAndWait` → spawn own copy.
- `maybeReArmOtelSession` (line 1032) has three call sites, all sharing one per-project throttle (`claimThrottleSlot`, `otel-receiver-spawn.json`):
  - `telemetry-hook.js:186` (`UserPromptSubmit`, inside `Promise.all`)
  - `lifecycle-hook.js:330` (every non-`SessionStart` lifecycle event)
  - `send-logs-hook.js:1342` (`Stop`)
  - `ce callers` only reported the `send-logs-hook` one; grep found the other two.

**Hook: config root** — `env-context.js` `loadConfig` (line 386) and `hook-guards.js` `resolveInstalledRoot` (line 69).
- Order: `ARTISYN_PROJECT_ROOT`, then the script's `<root>/.artisyn/marketplace`, then the git root of `CLAUDE_PROJECT_DIR`, then the git root of cwd.
- `getGitRoot` (`git-context.js:126`) resolves through `--git-common-dir`, so a linked worktree resolves to the main checkout. `keyPath` therefore sits under the main repo, while `CLAUDE_PROJECT_DIR` points at the worktree.

**Receiver** (`hook/.claude/telemetry_tool/otel-receiver.js`)
- `readRealtimeTarget(gitRoot)` (line 2373) already has the merge and `requireHttps` rules, `RT_CONFIG_FILES` and `configSignature` (mtime and size). It uses the single-slot `rtTargetCache`; FR-2 needs a map keyed by path.
- `sharedRealtimeTargets` / `setSharedRealtimeTarget` / `sharedRealtimeTarget(key)` (lines 2407–2441): the channel is keyed by normalized `gitRoot`. The signature includes a 12-hex `sha256(apiKey)`, and `update(realtime.apiKey)` throws on `undefined`. That is why `apiKey: ""` must stay in persisted entries; the v1.6.7 receiver has the same line.
- `currentRealtimeTarget` re-enables a disabled channel when the signature changes (`rt-enable`). `realtimeUsable` needs enabled, a `serverUrl` and an `apiKey`.
- Registry functions:
  - `normalizeRealtime` (line 3358) drops unknown fields.
  - `validateRegisterPayload` (line 3376) and `upsertRegistryEntry` (line 3422).
  - `pruneRegistry` / `loadRegistry` (line 3230).
  - `flushRegistry` (line 3249) writes `Object.fromEntries(registry)` as is, so the in-memory entry must be split from what gets persisted.
  - `targetFromEntry` (line 3491).
  - `handleSharedRegister` (line 4660) and `handleSharedShutdown` (line 4693, flushes then exits).
  - The realtime enqueue in the shared write path (line ~3859) is wrapped in try/catch and logs `rt-error`.
- Log-once patterns: the `dirGoneRepos` set and the bounded `logFirstRecord` set.

**Hook: stopping a receiver**
- `otel-restart.js` `stopReceiverAndWait(port, gitRoot, sessionId, opts)` (line 322) runs the shutdown → 3 s grace → `findPidOnPort` and kill → confirm sequence. It has no `sendShutdown` option yet.
- The TS twin `artisyn-hooks-installer/src/otel-restart.ts` (lines 50–61, 288) already has `sendShutdown`.

**Installer** (`artisyn-hooks-installer/src/install.ts`)
- `stopSharedReceiver(port)` (line 2879) uses `otel-handshake.ts` `shutdown`, which does its own hello. For the older-than check, call `hello` first or extend `shutdown`.
- `verifyInstalledReceiver` (line 2155) spawns the `bin/` copy when nothing answers. Its "older receiver … restarts with the new version after its idle-exit" message changes.
- The install flow, in order: `runUserStateBootstrap` (line 930) → `mergeSettings` (line 969) → `verifyInstalledReceiver` (line 993). The FR-8 stop fits before the verify step.
- `compareHookVersions` is in `downgrade-guard.ts:31`.
- `STATE_FILES_TO_REMOVE` (line 2875) and `user-state.ts` `stateFilePath` need the new state file.
- Settings writes (`.claude/settings.local.json`):
  - `readSettingsForMutation` (line 2449): invalid JSON exits 1, a `.bak` snapshot is written first.
  - `mergeOtelEnv` (line 2503) merges into `settings.local.json` and deletes an emptied block.
  - `removeOtelEnvKeys` / `stripOwnedOtelEnvKeys` (lines 2637–2690) remove only owned entries on uninstall.
  - `ensureConfigIgnored` (line 1570) keeps the file git-ignored.
  - `runUninstall` (line 1337) calls `removeOtelEnvKeys(claudeDir, 'settings.local.json', …)`; the deny-rule removal goes there.

**Hook: settings writer**
- No hook code writes a project `.claude/settings.local.json` today.
- The closest pattern is `user-otel-settings.js`:
  - `readUserSettings` returns `valid: false` on bad JSON and leaves the file alone.
  - `writeUserSettings` writes an `.artisyn-bak` backup and an atomic tmp + rename, and returns false when nothing changed.
- Read-side twin: `harness-snapshot.js` `readDenyReadRules` (line 352). Its `DENY_READ_RULE_RE` is `^Read\(.+\)$`; it dedups per source.
- The server takes only `project` deny rules into the secret audit (`server/src/secrets/secret-file-settings.ts`), so rules in `settings.local.json` change no server behaviour.

**Hook: SessionStart wiring**
- `lifecycle-hook.js` `runUserStateBootstrap` (line 90) runs before `announceOtelSession` (line 309).
- `bootstrapUserState` (`user-state-bootstrap.js:553`) is fail-soft: one `warn` per step, gated by `claimSessionWarning`. It is time-budgeted (1 s), runs under `.bootstrap.lock`, and also runs in `--installer` mode (the installer calls it). The deny-rule step can live here.
- Atomic per-user claim patterns: `.bootstrap.lock` (`acquireLock`, `wx`, stale takeover) and `uploader.lock`. `claimThrottleSlot` is per project and optimistic, so it does not fit a per-user throttle.

**Hook entries**
- `HOOKS_JSON` in `scripts/build-hooks-installer.js` (line 359) is the only source of the built plugin's `hooks/hooks.json`.
- `INSTALL_HOOK.md` (lines ~451+) has the JSON blocks that the drift check compares (event names only).
- The dogfooded `.artisyn/marketplace/plugins/log-hub-hooks/hooks/hooks.json` is updated by hand.
- No entry sets `timeout` today. Claude Code's defaults are 600 s for command hooks, but **30 s for `UserPromptSubmit`**, so the explicit timeout really matters there.

**Tests to extend**
- **S-HOOK-07** (`tests/scenarios/hook/s-hook-07.spec.ts`, steps 15–33): the shared receiver against a fake home and a fake hub.
  - Step 25 restarts with a persisted registry, so FR-1, FR-2 and FR-4 (registry file greps, seeded old-format entry, rename and restore of `log-hub.local.json`) extend here.
  - The `register()` helper sends `realtime: null`.
  - Only step 14 checks realtime, and in legacy mode; a shared-mode realtime step is new work.
- **S-COMPAT-01**, steps 20–25 (frozen 3.4.0 next to the current hook in one fake home): mixed-version FR-5 and FR-8 steps go here.
- **S-INST-01**: steps 6 and 6g (the user's permissions byte for byte, reinstall idempotent) and 8a (receiver smoke test). These cover the FR-6 and FR-8 install side.
- **S-INST-04**, steps 1–2: uninstall keeps the user's entries; FR-6 uninstall goes here.
- **S-HOOK-09**: the built plugin runs as `hooks.json` registers it; covers the hook timeout entries and the SessionStart deny rules.
- **Algorithm rows**: `otel-shared-routing.json` (`register` kind) and possibly `hook-user-state-bootstrap.json` for a new pure decision.
- **No contract registry rows** (no server route change).
- `scripts/__tests__/build-hooks-installer.test.js` covers only the event-name drift.

**Docs to touch (FR-7)**
- `user-docs/deployment-architecture.md:145-147`: item 10 says the key is held "in memory and in `~/.artisyn/otel/registry.json`".
- `user-docs/otel-architecture.md:52, 228`, `user-docs/connect-repository.md`, `hook/INSTALL_HOOK.md:704`.
- `docs/knowledgebase/hook-installation.md:231, 481, 492`.

## Open gaps

1. **No frozen previous-release hook.** The previous release is v1.6.7 = hook 4.0.0; the newest frozen fixture is 3.4.0. The FR-5 acceptance criteria name "the previous-release receiver/hook", so the plan has to freeze 4.0.0 (tag `v1.6.7`) into `tests/fixtures/legacy-hooks/`. The working tree is already at 4.0.1 (Node-version task); the MINOR bump makes it 4.1.0.
2. **Deny-rule path syntax** (from current Claude Code docs; the path table came from a summary and should be checked word for word):
   - `//path` is absolute, `~/path` is home-relative, `/path` is relative to the settings source, and a bare path follows gitignore rules.
   - Windows paths become POSIX: `C:\x` becomes `//c/x`. Case sensitivity on Windows is not documented.
   - Because a worktree's `keyPath` lies in the main checkout, the `log-hub.local.json` rule probably has to be the absolute `//…` form of `keyPath`; a repo-anchored `/…` pattern would miss it.
   - Undecided: the exact string (drive-letter case), how uninstall recognises an installer-owned rule after the repo has moved (e.g. by suffix `/.artisyn/config/log-hub.local.json`), and what happens to stale absolute rules.
   - Docs say a `Read` deny also blocks Grep/Glob and simple Bash file commands such as `cat`. That conflicts with the requirement's "does not stop a `Bash` `cat`" caveat; the docs should say "not every Bash read".
3. **Which re-arm sites replace the receiver.** `maybeReArmOtelSession` is shared by `UserPromptSubmit`, every lifecycle event and `Stop`. Doing the replacement inside it would let any of those block for up to 90 s, and only `SessionStart` and `UserPromptSubmit` get the new timeout. The plan must limit FR-8 to the two named sites or give more entries timeouts.
4. **Hook writer for project `settings.local.json`.** None exists, so the plan has to choose a backup convention (`.bak` like the installer, or `.artisyn-bak` like the hook's user-settings writer), whether the hook may create the file in a worktree, and whether it must also make sure it is git-ignored (the installer's `ensureConfigIgnored` has no hook twin).
5. **New atomic per-user throttle.** It needs `receiver-replace.json` holding `{lastAttemptAt, hookVersion}` plus failure counts per (old version, hook version). `claimThrottleSlot` is per project; the pattern to adapt is `acquireLock` / `wx`. The file name must also go into `user-state.js` `STATE_FILE_NAMES`, the TS `user-state.ts` and `STATE_FILES_TO_REMOVE`.
6. **90 s hello wait.** No helper exists; `helloAfterSpawn` stops at 2 s. The plan also needs to decide how the 90 s cap sits alongside the 1 s bootstrap budget on `SessionStart`.
7. **Cache key for the realtime channel.** The channel is keyed by `gitRoot` and keeps the latest registration's target. With `keyPath` the cache becomes a per-path map. The plan must decide which `keyPath` wins when sessions of one `gitRoot` register different paths (e.g. an old-hook derived path next to a new-hook path).
8. **Stale KB wording.** `otel-receiver.md`, `hook-api-versioning.md` and `hook-installation.md` say "a shared receiver is never restarted by a hook". Every one of those passages needs a rewrite, not an addition.
