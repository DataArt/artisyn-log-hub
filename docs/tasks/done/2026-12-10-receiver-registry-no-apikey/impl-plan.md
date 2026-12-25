---
type: "Plan"
title: "Receiver Registry Without the API Key — Implementation Plan"
description: "Plan for keyPath instead of the API key in the shared receiver registry, Read deny rules for the key files, and forced replacement of an older shared receiver (hook 4.1.0)."
---

# Implementation Plan — Receiver Registry Without the API Key

## TL;DR

- **Receiver keeps a path, not the key.** The register body's `realtime` gains `keyPath`; the new
  hook stops sending `apiKey`. The receiver resolves the key from `keyPath` (+ sibling
  `log-hub.json`) through a per-path, signature-keyed cache that generalises today's
  `readRealtimeTarget`; persisted entries always carry `apiKey: ""` + `keyPath` + `keySource`. An
  old hook's key lives in memory only. No new module (new code goes into existing hook/installer
  files), no new dependency, register contract stays 1. This reverses DD-19 ("the shared receiver
  never reads a repo's config files") for the realtime key only.
- **Deny rules are written by the hook's existing self-bootstrap, not by installer TS code.** A new
  `deny` step in `bootstrapUserState` writes `Read(~/.artisyn/otel/registry.json)` and
  `Read(//<posix keyPath>)` into `.claude/settings.local.json` of the installed root **and** of the
  session's launch dir (`CLAUDE_PROJECT_DIR`, only when it lies inside the installed root or is a
  linked worktree of the same repo). The installer gets it for free through its existing
  `--installer` bootstrap call; uninstall (TS) removes the two rules by shape. Rejected: a TS twin
  writer in the installer (one more twin to keep in step).
- **Rule strings are PoC-verified** (`docs/pocs/2026-12-10-1357-cc-read-deny-paths/`, real Claude
  Code 2.1.332 on Windows): `//d/…` absolute rules work (drive letter case-insensitive), `~/`
  resolves to `%USERPROFILE%`, and only the launch dir's `settings.local.json` applies on Windows
  (subdirectory and worktree sessions) while the docs say macOS/Linux read the repo-root one —
  hence the two target files. Rejected: a repo-anchored `/…` or `**/…` rule (cwd-dependent, misses
  the worktree case where the key file is in the main checkout).
- **A hook now restarts an older shared receiver** (FR-8) — reverses the documented "a hook never
  restarts a shared receiver" rule. At `SessionStart` and at the `UserPromptSubmit` re-arm only
  (not at `Stop` / other lifecycle re-arms, which keep their short budgets), plus at install.
  Authenticated shutdown, own copy spawned, hello awaited up to 90 s, per-user 60 s throttle and a
  3-failure back-off in one new per-user state file (claimed under the existing `.bootstrap.lock`,
  no new lock). The `UserPromptSubmit` version check runs ahead of the per-project re-arm throttle
  so it is not starved by `Stop` / turn-event re-arms. `SessionStart` / `UserPromptSubmit` hook
  entries get `timeout: 120`.
- **External surface:** additive `realtime.keyPath` (and dropped `realtime.apiKey`) in the
  hook → receiver register body; new persisted shape of `registry.json` entries; new per-user file
  `receiver-replace.json`; new `permissions.deny` entries in `.claude/settings.local.json`;
  `timeout` on two hook entries. No server API or DB change.
- **Version:** hook 4.0.1 → **4.1.0** (MINOR); the previous release's hook 4.0.0 is frozen as a
  legacy fixture so the mixed-version steps run against the real previous receiver.

## Reference

Requirements: [requirements.md](requirements.md) · research archive: [research/findings-1.md](research/findings-1.md) ·
PoC: [docs/pocs/2026-12-10-1357-cc-read-deny-paths/](../../../pocs/2026-12-10-1357-cc-read-deny-paths/README.md)

## Architecture decisions

- **New-hook target resolution.** For an entry with `keySource: 'keyPath'` the receiver takes the
  whole realtime target (`enabled`, `serverUrl`, `apiKey`, `intervalMs`, `requireHttps`) from the
  `keyPath` files with `readRealtimeTarget`'s merge rules; the register's non-secret fields are only
  an echo for older receivers. For `keySource: 'register'` (old hook) memory uses the register's
  target as-is; after a reload only `apiKey` comes from the derived file and the persisted
  non-secret fields stay authoritative (FR-1).
- **`keyPath` validation:** accepted only when absolute and ending (separator-normalised) in
  `.artisyn/config/log-hub.local.json`; otherwise ignored and the entry is treated as
  `keySource: 'register'` with a derived `keyPath = <gitRoot>/.artisyn/config/log-hub.local.json`.
- **Key cache:** a bounded `Map<keyPath, {sig, target}>`, `sig` = mtime+size of both files (reuse
  `configSignature` / `RT_CONFIG_FILES`); two `stat`s per resolution, a read only on change.
  Legacy mode keeps its single-slot `rtTargetCache` untouched.
- **Realtime channel** stays keyed by normalised `gitRoot`; the latest register for that `gitRoot`
  decides its `keyPath` / `keySource` (same "latest registration wins" rule as today's target).
  The channel signature keeps the 12-hex `sha256(apiKey)` of the *resolved* key, so fixing the key
  file ends an auto-disable without a re-register.
- **Resolution failure** (missing / unreadable / unparsable files, no `serverUrl` or `apiKey`):
  that channel sends nothing and makes no request; one `receiver.log` line per `(keyPath, sig)`
  through a bounded log-once set (the `logFirstRecord` pattern). The next flush re-stats.
- **Persisting:** `flushRegistry` writes a projection (`toPersistedEntry`) instead of the live
  entry — `realtime.apiKey` is always `""`, `keyPath` always set. A loaded entry that held a
  non-empty key marks the registry dirty, so the regular debounced flush rewrites it (FR-4).
- **Hook register body:** `buildRealtimeTarget(config, cwd)` returns
  `{enabled, serverUrl, intervalMs, keyPath}` with
  `keyPath = path.join(resolveInstalledRoot(cwd), '.artisyn', 'config', 'log-hub.local.json')`;
  still `null` when the config has no `serverUrl` (as today). Legacy (per-project) registration is
  unchanged.
- **Replacement lives in `otel-register.js`'s shared path,** as one internal function
  `replaceOlderSharedReceiver(port, handshake, ctx) → {replaced: boolean, handshake}`: hello result →
  `isOlderVersion(receiverVersion, HOOK_VERSION)` → claim the per-user slot →
  `stopReceiverAndWait(…, {sendShutdown: () => sharedAuthedPost(port, hs, SHUTDOWN_PATH, {})})`
  (the callback form of the TS twin, as the installer's `stopSharedReceiver` uses it)
  → spawn the hook's own `otel-receiver.js` → hello poll until 90 s
  (`RECEIVER_REPLACE_WAIT_MS = 90000`) → caller registers with whatever answers. Unknown version is
  never "older" (existing `isOlderVersion`).
- **Who calls it:** `announceOtelSession(…, {replaceOlder})` passes the flag to `announceShared`;
  the `SessionStart` call in `lifecycle-hook.js` passes `true`. `maybeReArmOtelSession(…,
  {replaceOlder: true})` is passed only by the `UserPromptSubmit` call site in `telemetry-hook.js`;
  with it, a shared hello + version check runs **before** the per-project re-arm throttle
  (`claimThrottleSlot`), gated only by the per-user replace throttle, so turn-event and `Stop`
  re-arms cannot starve it; a loopback hello per prompt is the accepted cost. The lifecycle and
  `Stop` re-arms keep `replaceOlder` false and their current behaviour.
- **`otel-restart.js` `stopReceiverAndWait`** gets the `sendShutdown` option with the same meaning
  and default as `otel-restart.ts`: a callback returning the shutdown status; absent → today's
  unauthenticated shutdown (twin row in `twins-and-cross-cutting-rules.md` updated).
- **Per-user throttle and back-off** live in `user-state-bootstrap.js` (it stays the only writer of
  per-user state under `~/.artisyn/otel/`): exported I/O helpers `claimReceiverReplace(…)` /
  `recordReceiverReplaceResult(…)` that `otel-register.js` calls, around a pure decision
  `decideReceiverReplace({receiverVersion, hookVersion, state, now}) → {decision: 'replace' |
  'skip-not-older' | 'skip-throttled' | 'skip-backoff'}` (60 s since `lastAttemptAt`; 3 failures
  for key `"<receiverVersion>|<hookVersion>"`). The read-decide-write of the state file (atomic tmp +
  rename) runs under the existing `.bootstrap.lock` via `acquireLock` from `user-state-bootstrap.js`
  (exported, short wait); a lock that cannot be taken counts as `skip-throttled`. A replacement
  counts as success when the hello after it reports a version not older than the hook; success
  clears that key's counter.
- **Deny-rule step:** pure `mergeDenyReadRules(settings, rules) → {next, changed}` (adds missing
  rules to `permissions.deny`, keeps order and every other key, never duplicates) plus an I/O step
  in `bootstrapUserState` that, for each target file, reads with `readUserSettings`, skips an
  invalid file with one warning (`claimSessionWarning`), and writes atomically (tmp + rename, the
  `atomicWriteText` helper) **without** a `.artisyn-bak` backup — the change is an additive merge
  of two strings, and a backup would litter the user's repo (subdirectory / worktree launch dirs)
  with files no uninstall removes. The step runs regardless of the per-user steps' outcome (an
  unwritable `~/.artisyn` or a port probe that used up the session budget does not skip it); it
  is a few `stat`s and at most two small writes. Rule strings: `denyRuleStrings(keyPath)`; the absolute form is
  `'//' + posix(keyPath)` with a Windows drive `D:\x` rendered as `d/x` (lowercase, per the docs'
  example; the PoC showed case does not matter). The pure helpers live in `user-state-bootstrap.js`
  (no new module). Targets: `<installedRoot>/.claude/settings.local.json` and, in session mode when
  different, `<CLAUDE_PROJECT_DIR or stdin cwd>/.claude/settings.local.json` — the latter only when
  that directory lies inside the installed root or shares its git common dir (a linked worktree);
  a session launched anywhere else never gets a `.claude/` folder created. The step runs outside
  `.bootstrap.lock` (per-project files).
- **No git-ignore handling for hook-created files.** The hook does not touch `.gitignore` or
  `info/exclude`; a `settings.local.json` it creates in a subdirectory holds only paths (no secret),
  and `.claude/settings.local.json` is Claude Code's own per-developer file. The docs note that such
  a file may show as untracked. Rejected: writing `<git-common-dir>/info/exclude` (a write into the
  user's git metadata the requirements do not ask for, with no uninstall path).
- **Uninstall:** `runUninstall` removes from the install root's `settings.local.json` exactly the
  rules matching the installer-owned shapes — `Read(~/.artisyn/otel/registry.json)` and
  `Read(//<anything>/.artisyn/config/log-hub.local.json)` — deleting an emptied `deny` /
  `permissions` / file the way `removeOtelEnvKeys` handles an emptied `env`. Rules in subdirectory
  or worktree `settings.local.json` files are left (they deny a path, harmless; documented).
- **Installer FR-8:** after `mergeSettings` and before `verifyInstalledReceiver`, hello the shared
  port; if `receiverVersion` is older than the installed plugin's `version.json`
  (`compareHookVersions`), call `stopSharedReceiver(port)`; failures warn and never fail the install.
  `verifyInstalledReceiver` then spawns the new `bin/` copy; its "restarts after idle-exit" message
  is reworded.
- **New twin rows** in `twins-and-cross-cutting-rules.md`: hook `denyRuleStrings` ↔ installer
  uninstall rule-shape matcher (JS ↔ TS), and the `receiver-replace.json` name in `user-state.js` ↔
  `user-state.ts`; both pinned by the algorithm rows / scenario steps in Test coverage plan.

## External surface

**API (server):** None — no route, payload or permission change. Deny rules in
`settings.local.json` do not reach the server's secret audit (it reads `project` rules only).

**DB:** None.

**Other:**

- **Hook → shared receiver register body (`POST /artisyn/register`, contract 1).**
  `realtime: { enabled: boolean, serverUrl: string, intervalMs: number, keyPath: string }` — new
  optional `keyPath` (absolute path of the installed root's `.artisyn/config/log-hub.local.json`);
  `apiKey` no longer sent by hook ≥ 4.1.0. New receiver: `keyPath` present and valid → key from
  file, any `apiKey` ignored; no `keyPath` + `apiKey` → that key (in memory only). *Backward
  compatible:* contract number unchanged; an old receiver drops the unknown field (verified in the
  4.0.0 `normalizeRealtime`) and simply has no realtime for new-hook repos until replaced (FR-5,
  FR-8); uploads unaffected.
- **`~/.artisyn/otel/registry.json` entry `realtime`** persisted as
  `{ enabled, serverUrl, apiKey: "", intervalMs, keyPath: string, keySource: "keyPath" | "register" }`.
  *Backward compatible:* old-format entries (non-empty `apiKey`, no `keyPath`) load and are
  rewritten at the next flush; an older receiver loading the new format sees `apiKey: ""` (its
  `sha256` of the field does not throw) and ignores the extra fields — no realtime for those
  entries until re-register.
- **Shared receiver `POST /artisyn/shutdown`** — existing authenticated endpoint, now also called
  by the hook (`sharedAuthedPost`). No contract change.
- **New per-user file** `~/.artisyn/otel/receiver-replace.json`
  `{ lastAttemptAt: number /* epoch ms */, hookVersion: string, failures: { "<receiverVersion>|<hookVersion>": number } }`,
  written only by `user-state-bootstrap.js` helpers under the existing `.bootstrap.lock` and listed
  among its per-user writers; listed in `user-state.js` `STATE_FILE_NAMES`, the TS
  `user-state.ts`, and the installer's `STATE_FILES_TO_REMOVE` (removed by the last uninstall).
  An unreadable/unparsable file is treated as empty state. *Backward compatible:* unknown to older
  hooks, which never read it.
- **`.claude/settings.local.json` `permissions.deny`** (installed root and session launch dir):
  `Read(~/.artisyn/otel/registry.json)` and `Read(//<posix abs keyPath>)`, e.g.
  `Read(//c/src/repo/.artisyn/config/log-hub.local.json)` / `Read(//home/u/repo/.artisyn/config/log-hub.local.json)`.
  Merged, never duplicated, user rules untouched; unparsable file left byte-for-byte; never written
  to the tracked `.claude/settings.json`. Files created: at most `.claude/` +
  `.claude/settings.local.json` in the installed root and in a subdirectory/worktree launch dir;
  no backup files. Uninstall removes the two shapes from the install root's file only; files in
  subdirectory/worktree launch dirs are left (documented; they only deny a path).
  *Backward compatible:* additive. The hook's harness snapshot hashes every deny rule (local ones
  included) into its snapshot id, so each repo's snapshot id changes once and one new snapshot is
  uploaded; the uploaded content is unchanged (only `project` rules are sent) — accepted.
- **Plugin `hooks/hooks.json` / `INSTALL_HOOK.md` hook entries:** every command entry of
  `SessionStart` and `UserPromptSubmit` gets `"timeout": 120` (generated from `HOOKS_JSON` in
  `scripts/build-hooks-installer.js`, mirrored in `INSTALL_HOOK.md` and the dogfooded plugin).
  *Backward compatible:* `timeout` is a standard Claude Code hook field.
- **Behaviour contract change:** "a hook never stops a shared receiver" becomes "hook ≥ 4.1.0 and
  the installer stop a shared receiver whose `receiverVersion` is older". Hooks < 4.1.0 never stop a
  shared receiver at all, and a newer hook only stops an older one, so no ping-pong. The shared
  receiver now reads a repo's config files for the realtime key (reverses DD-19 for that purpose).
- **Version:** `hook/.claude/telemetry_tool/version.json` 4.1.0; installer package follows via
  `npm run build:hooks-installer`.

## Test coverage plan

- **Algorithm (`otel-shared-routing`):** rows in `docs/algorithm-examples/otel-shared-routing.json`
  for `register` (valid / invalid / relative `keyPath`; `apiKey` ignored when `keyPath` present) and
  a new `persist` kind for `toPersistedEntry` (always `apiKey: ""`, derived `keyPath`, `keySource`);
  doc table and rules updated in `docs/knowledgebase/algorithms/otel-shared-routing.md`.
- **Algorithm (`hook-user-state-bootstrap`):** new kinds `replace` (`decideReceiverReplace`) and
  `deny` (`mergeDenyReadRules` + `denyRuleStrings`, Windows and POSIX paths) in
  `docs/algorithm-examples/hook-user-state-bootstrap.json` and its doc.
- **Scenario S-HOOK-07** (shared receiver, fake home/hub): registry holds no key + holds `keyPath`;
  realtime after a receiver restart; moved repo; seeded old-format entry rewritten; old-hook body
  key in memory then derived file; nested-repo `keyPath`; rename/restore of `log-hub.local.json`
  (one log line, resumes); recursive `~/.artisyn/` grep for the key.
- **Scenario S-COMPAT-01** (mixed versions in one fake home, frozen 4.0.0 fixture): 4.0.0 receiver
  loads the new registry and accepts the new body; 4.0.0 hook + new hook share a receiver and both
  upload/stream; new `SessionStart` replaces the 4.0.0 receiver once per 60 s; same-version not
  restarted; mid-session old receiver replaced at the `UserPromptSubmit` re-arm; failed start →
  a receiver still answers, back-off after 3; key only in tracked `log-hub.json` keeps realtime.
- **Scenario S-INST-01** (install): deny rules once in `settings.local.json`, none in
  `settings.json`, reinstall idempotent, user rules byte-for-byte; install stops an older running
  receiver. **S-INST-04** (uninstall): the two rules removed, user entries unchanged.
- **Scenario S-HOOK-09** (built plugin as `hooks.json` registers it): entries carry `timeout: 120`;
  a `SessionStart` of a previously installed repo adds the rules (root and subdirectory/worktree
  launch dir); broken `settings.local.json` left byte-for-byte with one warning.
- No API contract rows (no route change).

## Implementation Chunks

| # | Chunk | Items | Notes |
|---|-------|-------|-------|
| 1 | Receiver: keyPath resolution and keyless registry | 6 | first; receiver-only |
| 2 | Hook register body and receiver replacement | 6 | builds on 1's register contract |
| 3 | Deny-rule bootstrap step | 6 | independent of 2; hook bootstrap only |
| 4 | Installer: older-receiver stop, uninstall, state files | 4 | needs 2's state-file names and 3's rule shapes |
| 5 | Hook entry timeouts, version bump, packaging | 4 | needs 1–4 code done |
| 6 | Docs and in-app help | 5 | needs final behaviour |
| 7 | Tests: algorithm rows, legacy fixture, scenario steps | 6 | last |

### Chunk 1 — Receiver: keyPath resolution and keyless registry
The shared receiver resolves realtime keys from `keyPath` and never writes a key to disk.
Where: `hook/.claude/telemetry_tool/otel-receiver.js` (register validation, registry load/flush, shared realtime target)
- [ ] `validateRegisterPayload` / `normalizeRealtime` accept `keyPath` per Architecture decisions (validation, `keySource`), ignoring `apiKey` when a valid `keyPath` is present
- [ ] `flushRegistry` persists entries in the shape in External surface (`apiKey: ""`, `keyPath`, `keySource`); no file under `~/.artisyn/` (incl. the `.tmp`) and no `receiver.log` line ever contains a key value
- [ ] An old-format loaded entry keeps working from its key in memory and is rewritten keyless at the next debounced flush
- [ ] Shared realtime resolves the target per `keySource` through a per-`keyPath` signature cache; a key change re-enables an auto-disabled channel without a re-register
- [ ] A missing/broken key file sends nothing, makes no request, logs one line per `(keyPath, signature)` and resumes by itself when the file is fixed
- [ ] OTEL routing, uploads and legacy-mode realtime behave exactly as before

### Chunk 2 — Hook register body and receiver replacement
The new hook sends `keyPath` instead of the key and replaces an older shared receiver at `SessionStart` and `UserPromptSubmit`.
Where: `hook/.claude/telemetry_tool/otel-register.js`, `otel-restart.js`, the `SessionStart` / `UserPromptSubmit` call sites in `lifecycle-hook.js` / `telemetry-hook.js`, `user-state.js` (state file name), `user-state-bootstrap.js` (`decideReceiverReplace` + the claim/record helpers, header's per-user writer list)
- [ ] The shared register body's `realtime` matches External surface (`keyPath` under `resolveInstalledRoot(cwd)`, no `apiKey`); legacy registration unchanged
- [ ] `SessionStart` (via `announceOtelSession` → `announceShared`) and the `UserPromptSubmit` re-arm (`replaceOlder: true`, checked ahead of the per-project re-arm throttle; no other call site) replace an older receiver per Architecture decisions, waiting at most 90 s and then registering with whatever answers plus one warning
- [ ] `decideReceiverReplace` and the `receiver-replace.json` state (written only by `user-state-bootstrap.js`, under `.bootstrap.lock`) implement the 60 s per-user throttle and the 3-failure back-off keyed by `(receiverVersion, hookVersion)`; the file is in `STATE_FILE_NAMES` and the module header's per-user writer list
- [ ] `stopReceiverAndWait` supports the `sendShutdown` callback like its TS twin (twin row updated) and the replacement passes the authenticated one, so a shared receiver never gets the unauthenticated shutdown
- [ ] Same-version, newer or unknown-version receivers are never stopped; any failure is fail-soft (never fails the session)
- [ ] `otel-register.js` header and comments no longer claim the shared path never restarts a receiver

### Chunk 3 — Deny-rule bootstrap step
Every `SessionStart` (and the installer's bootstrap call) ensures the two `Read` deny rules.
Where: `hook/.claude/telemetry_tool/user-state-bootstrap.js` (new step and the pure `mergeDenyReadRules` / `denyRuleStrings`), reusing `user-otel-settings.js` read/write helpers
- [ ] Rule strings and target files match External surface and Architecture decisions (installed root always; launch dir in session mode when different and inside the installed root or a linked worktree of it)
- [ ] Missing rules are added once, existing rules and every other settings key are kept; a second run changes nothing
- [ ] An unparsable `settings.local.json` is left byte-for-byte, one warning is logged, the session completes; no backup file is created by this step
- [ ] The step still runs when the per-user steps fail or use up the session budget
- [ ] A session launched outside the installed root / its worktrees gets no `.claude/` folder created; no `.gitignore` or `info/exclude` is touched
- [ ] The step works in `--installer` mode for the install root and never writes `.claude/settings.json`

### Chunk 4 — Installer: older-receiver stop, uninstall, state files
The installer stops an older shared receiver and cleans up the new rules and files.
Where: `artisyn-hooks-installer/src/install.ts`, `user-state.ts`, `otel-handshake.ts`
- [ ] Install stops a running shared receiver whose `receiverVersion` is older than the installed hook (before `verifyInstalledReceiver`), leaves same/newer/unknown running, and never fails on a stop error
- [ ] Uninstall removes exactly the two installer-owned rule shapes from the install root's `settings.local.json`, deleting emptied containers like `removeOtelEnvKeys`; user rules unchanged
- [ ] `receiver-replace.json` is in `user-state.ts` and `STATE_FILES_TO_REMOVE`
- [ ] Installer messages about the older receiver are reworded to the new behaviour

### Chunk 5 — Hook entry timeouts, version bump, packaging
The shipped plugin registers the new timeouts and version 4.1.0 everywhere it is packaged.
Where: `scripts/build-hooks-installer.js` (`HOOKS_JSON`), `hook/.claude/telemetry_tool/version.json`, `hook/INSTALL_HOOK.md` hook JSON blocks, `.artisyn/marketplace/plugins/log-hub-hooks/` (dogfooded copy)
- [ ] Every `SessionStart` and `UserPromptSubmit` command entry carries `"timeout": 120` in `HOOKS_JSON`, `INSTALL_HOOK.md` and the dogfooded `hooks/hooks.json`
- [ ] Hook version is 4.1.0 and `npm run build:hooks-installer` has propagated it
- [ ] The dogfooded plugin under `.artisyn/marketplace/plugins/log-hub-hooks/` is refreshed per `.claude/rules/hook.md` (scripts + `plugin.json` version)
- [ ] `INSTALL_HOOK.md` is synced with the code via the `update-install-instructions` skill

### Chunk 6 — Docs and in-app help
Docs describe the keyless registry, the forced replacement and the deny rules.
Where: `docs/knowledgebase/` (`otel-receiver.md`, `hook-api-versioning.md`, `hook-installation.md`, `twins-and-cross-cutting-rules.md`), `hook/INSTALL_HOOK.md` per-user state table, `user-docs/` (`deployment-architecture.md`, `otel-architecture.md`, `connect-repository.md`), `client/public/help/`
- [ ] KB register contract, registry, realtime target and the per-user state tables show `keyPath` / no key and the new state file; every "a hook never restarts a shared receiver" and DD-19 "the shared receiver never reads a repo's config files" passage (KB and the `buildRealtimeTarget` doc comment) is rewritten; `hook-api-versioning.md` gets a 4.1.0 history row
- [ ] `twins-and-cross-cutting-rules.md` has the new twin rows per Architecture decisions, and its "Per-user state writers" row (and `hook-installation.md` per-user state section) lists `receiver-replace.json`
- [ ] Installer docs and `user-docs/connect-repository.md` describe the deny rules, where they are written (incl. a possibly untracked subdirectory `settings.local.json`), and that they do not stop every `Bash` read (e.g. a script opening the file)
- [ ] `user-docs/deployment-architecture.md` item 10 and `user-docs/otel-architecture.md` per-user files table match the new behaviour
- [ ] `npm run build:help` has regenerated the in-app help

### Chunk 7 — Tests: algorithm rows, legacy fixture, scenario steps
Every changed behaviour is covered by the allowed test kinds.
Where: `docs/algorithm-examples/`, `docs/knowledgebase/algorithms/`, `tests/fixtures/legacy-hooks/`, `tests/scenarios/hook/s-hook-07.spec.ts`, `s-hook-09.spec.ts`, `s-compat-01.spec.ts`, `tests/scenarios/installer/s-inst-01.spec.ts`, `s-inst-04.spec.ts`
- [ ] Algorithm rows and doc updates per Test coverage plan pass in the hook algorithm tests
- [ ] Hook 4.0.0 (tag `v1.6.7`) is frozen with `scripts/scenarios/freeze-legacy-hook.mjs` and used by S-COMPAT-01
- [ ] S-HOOK-07 steps cover the FR-1/2/3/4 and NFR-security acceptance criteria listed in Test coverage plan
- [ ] S-COMPAT-01 steps cover the FR-5/FR-8 mixed-version acceptance criteria
- [ ] S-INST-01 / S-INST-04 / S-HOOK-09 steps cover the FR-6 install, uninstall, self-heal, subdirectory/worktree, broken-file and timeout criteria
- [ ] The touched scenarios pass on the dev stand and the fast set is green
