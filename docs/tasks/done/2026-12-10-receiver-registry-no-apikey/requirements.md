---
type: "Task"
title: "Receiver Registry Without the API Key"
description: "The shared OTEL receiver stops writing the Log Hub API key to ~/.artisyn/otel/registry.json (it keeps a path to the repo config instead) and the installer adds Claude Code Read deny rules for the key files."
---

# 2026-12-10: Receiver Registry Without the API Key

**Status:** done
**Archived:** 2026-12-25
**Priority:** high
**Type:** bug
**Module(s):** hook, installer
**Owner:** denis.tsyplakov
**Created:** 2026-12-10
**Tracker:** GH-228 https://github.com/DataArt/artisyn-log-hub/issues/228

## Description

The shared OTEL receiver persists the Log Hub API key in plain text in
`~/.artisyn/otel/registry.json`; an agent read that file and the key landed in a session transcript
uploaded to Log Hub (user report). The receiver must persist a path to the repo config
instead of the key, and the installer adds Claude Code `Read` deny rules for the key files.

**Out of scope (owner decision):** redacting keys from transcripts before upload (it would have to
be systemic, for every kind of key — maybe later), encryption at rest, per-machine scoped server
keys.

### How it happens today

- On `SessionStart` the hook registers the session with the per-user shared receiver
  (`POST /artisyn/register`, register contract 1). `buildRealtimeTarget(config)`
  (`hook/.claude/telemetry_tool/otel-register.js:149`) copies `serverUrl` and `apiKey` from the
  repo's `.artisyn/config/log-hub(.local).json` into the request's `realtime` object.
- The receiver keeps that object in the `RegistryEntry` and persists the whole registry to
  `~/.artisyn/otel/registry.json` (`flushRegistry`, `otel-receiver.js`, 24 h TTL, 5 s debounce,
  idle-exit, shutdown). The key sits there in plain text, next to the session ids. Mode `0o600`
  only protects it from other OS users; on Windows it does nothing.
- The key is the user's **server** API key: the receiver sends it as `X-API-Key` to
  `/api/v2/otel-realtime` (`otel-receiver.js:2921`), and the same key uploads sessions
  (`/api/v2/logs` replaces `logs.body` of an existing session), posts attribution and cost-advisor
  data, and reads `GET /api/v2/okf-usage/facts` (prompts, reads, changes of a session by id).
- An agent that reads `registry.json` (e.g. while inspecting the user's setup) pulls the key into
  its transcript, and the hook uploads that transcript to Log Hub, where team managers and trainers
  may read it.
- The receiver already has a reader that resolves the key from the repo config:
  `readRealtimeTarget(gitRoot)` (`otel-receiver.js:2373`, merges `log-hub.json` +
  `log-hub.local.json`, caches by file mtime signature, honours `requireHttps`). Today it is used
  in legacy (per-project) mode only.
- The upload queue (`~/.artisyn/upload/`) already stores no key: `--run-job` calls
  `loadConfig(job.cwd)` at run time. `repos.json` stores no key either.
- The installer writes no `permissions.deny` rules today.

The repo config `.artisyn/config/log-hub.local.json` remains the one place the key lives.

## Functional Requirements

- **FR-1 — `keyPath` instead of the key.** The realtime target gets a
  new field `keyPath`: the absolute path of `.artisyn/config/log-hub.local.json` under
  `resolveInstalledRoot(cwd)` — the same file `loadConfig` reads, never built from the registered
  `gitRoot` (a nested repo's config must not decide where realtime goes). The rule, both in the
  register body and in a `registry.json` entry, is:
  - `keyPath` present → the key comes from that file (FR-2); an `apiKey` next to it is ignored;
  - no `keyPath`, `apiKey` present (an old hook's register, an entry written by an old receiver)
    → that key is used, as today.
  The new receiver always writes `keyPath` and never writes a key value to `registry.json`: the
  persisted `realtime.apiKey` is always the empty string `""` (an older receiver hashes
  `realtime.apiKey` of a loaded entry and throws on a missing field — FR-5 downgrade). For a
  register from an old hook (key, no `keyPath`) it uses the register's key while the entry is in
  memory and persists a `keyPath` derived from the registered `gitRoot` together with the
  registered non-secret `serverUrl` / `enabled` / `intervalMs`. A derived `keyPath` is
  persistence-only (the entry is marked, e.g. `keySource: 'register' | 'keyPath'`): only a
  hook-sent `keyPath` makes a register's `apiKey` ignored. After a reload, a derived entry takes
  only `apiKey` from the derived file; its persisted settings stay authoritative.
- **FR-2 — key resolved from `keyPath`.** The receiver reads `serverUrl` / `apiKey` / realtime
  settings from the `keyPath` file and its sibling `log-hub.json` with the same merge rules as
  today (local wins, `requireHttps` from the local file only — `readRealtimeTarget`), cached by
  the files' signature and re-read when they change. When the files are missing, unparsable,
  unreadable or yield no `serverUrl` / `apiKey`, that channel sends no realtime and makes no
  request to the server; `receiver.log` gets one line per (keyPath, signature), never per record.
  The files are stat-ed again at the next realtime flush, and as soon as they yield a key realtime
  resumes without a re-register. OTEL routing and uploads are never affected.
- **FR-3 — `keyPath` follows the repo.** Every register (and every other hook → receiver
  interaction that carries it) overwrites `keyPath`, so a repo folder that was moved or renamed is
  picked up on the next session or hook call without manual steps.
- **FR-4 — existing registry files are cleaned.** A `registry.json` written by an older receiver
  that still holds keys loads as before (the key branch of FR-1) and is rewritten at the next
  persist with `keyPath` and without the key; a persisted entry never holds both `keyPath` and a
  non-empty `apiKey`.
- **FR-5 — compatibility with old installations (mandatory).** Users update the hook late, and
  one shared receiver serves every repo of the OS user, whatever hook version each repo has
  (the receiver copy in `~/.artisyn/otel/bin/` is only ever replaced by a newer one). Every
  combination below keeps uploads and realtime working, with no re-install and no manual step:
  - **Old hook (2.30.0 – 4.x) → new receiver.** The old hook keeps sending `realtime.apiKey` in
    the register body (register contract 1); the new receiver handles it by the key branch of
    FR-1. After a receiver restart the key comes from the derived `keyPath` (FR-2); the old hook's
    periodic re-arm (`maybeReArmOtelSession`, throttled 60 s) also puts it back in memory.
  - **New hook → old receiver.** The new hook sends `keyPath` and **no longer sends
    `realtime.apiKey`**. An old receiver may be one that was running before the update, or one an
    old hook in another repo spawned later (the shared path spawns the hook's own plugin copy of
    `otel-receiver.js`, not `~/.artisyn/otel/bin/`, whenever no receiver answers hello); FR-8
    replaces it at the next new-hook `SessionStart`. Until then (or if the stop fails) uploads keep
    working (the uploader reads the key from the repo config) and only realtime is off for
    new-hook repos. `keyPath` is additive: an old receiver ignores it without rejecting the
    register (`normalizeRealtime` drops unknown fields), and the register contract number does not
    change.
  - **Legacy per-project receiver (hook < 2.30.0, or a hook without `port.json`).** Unchanged: it
    has no registry and already reads the key from the repo config.
  - **Old installation layouts.** The key may be in `log-hub.local.json` or, in older setups, in
    the tracked `log-hub.json`; resolution reads both with today's merge rules (local wins). A repo
    whose config yields no key gets no realtime (FR-2 failure rule) — the same as a repo with no
    key today — and never an error that breaks the session. An old-hook session in a nested repo or
    with `ARTISYN_PROJECT_ROOT` set may have no realtime after a receiver restart until its next
    re-arm (accepted).
  - **Existing `registry.json` files** in the old shape load without error (FR-4); an older
    receiver loading a new-format file does not fail and its entries have no realtime until the
    hook re-registers.
  - **Server:** no route or payload change.
- **FR-6 — Read deny rules.** The installer adds Claude Code `permissions.deny` `Read(...)` rules
  for the key files — the repo's `.artisyn/config/log-hub.local.json` and
  `~/.artisyn/otel/registry.json` — to the per-developer `.claude/settings.local.json`, never the
  tracked `.claude/settings.json`. The tracked `.artisyn/config/log-hub.json` gets no deny rule
  and is not touched (owner decision). The deny rules cover only the `Read` tool, not an agent's
  `Bash` `cat`. The installer merges into existing rules without duplicates and without touching
  rules the user wrote. A re-install leaves them as they are. A **hook update** adds them too: on
  every `SessionStart` the
  hook's self-bootstrap writes each of the two rules into `.claude/settings.local.json` when it is
  not there, so repos installed before this change get them without a re-install, and a removed
  rule comes back at the next session (by design). An unparsable
  `settings.local.json` is left untouched (logged, never a session failure).
  Which files: the installer writes the install root's `.claude/settings.local.json`; the hook
  writes the `.claude/settings.local.json` of the project Claude Code loaded for the session
  (`CLAUDE_PROJECT_DIR`, e.g. a linked worktree). In every case the `log-hub.local.json` rule names
  the same file `keyPath` names (FR-1), so a worktree or subdirectory session is covered.
- **FR-8 — an older receiver is replaced on install / update.** Today a shared receiver is
  stopped only by `--restart-otel-receiver` and the last uninstall, so an old receiver can keep
  running (and keep writing keys) long after the hook was updated, and old hooks keep spawning
  their own older copy (FR-5). Three triggers stop a running shared
  receiver whose `receiverVersion` (from hello) is older than this hook (authenticated
  `POST /artisyn/shutdown`, then the existing `stopReceiverAndWait` grace / force-kill / confirm
  wait):
  - **install** — the installer reuses `stopSharedReceiver(port)` (`install.ts`) behind the
    `receiverVersion` older-than check; the next session or hook call spawns the new copy;
  - **every `SessionStart` of the new hook** — the shared register
    path stops it and spawns this hook's own copy, then registers. The shutdown is sent with
    `sharedAuthedPost(port, handshake, SHUTDOWN_PATH, {})` (`otel-register.js`), and
    `otel-restart.js` gets the same `sendShutdown` option as its TS twin `otel-restart.ts` (the
    two kept in step) — the hook's current unauthenticated shutdown gets a 401 from a shared
    receiver. This replaces today's rule "the shared path never stops or restarts a receiver"
    (`otel-register.js` header). Throttled per OS user (60 s, as `OTEL_RESTART_THROTTLE_MS`) so
    concurrent `SessionStart`s in several repos do not race: one state file under
    `~/.artisyn/otel/` (e.g. `receiver-replace.json`, `{lastAttemptAt, hookVersion}`) claimed with
    an atomic write, separate from the per-project legacy `OTEL_RESTART_STATE_FILE`; it is listed
    among the per-user writers in `user-state-bootstrap.js` and in the installer's
    `STATE_FILES_TO_REMOVE`. A call that loses the throttle registers with whatever receiver
    answers and gets realtime at its next re-arm after the replacement. An old hook never
    restarts a newer receiver, so there is no ping-pong;
  - **every `UserPromptSubmit` re-arm of the new hook** (`maybeReArmOtelSession`) — the same replacement as on `SessionStart`, under the same per-user throttle, so
    an old receiver spawned mid-session by an old hook is replaced within about one re-arm
    interval.

  Safety of the replacement (owner decision: losing the OTEL records in flight during the restart
  is accepted, the data flow must never stop for good):
  - a receiver is stopped only after hello confirmed it is older; the stopping hook then always
    spawns its own copy and waits for its hello (90 s cap, below) — a replacement never ends with
    the port left without a receiver because of this hook;
  - the old receiver persists its registry on the authenticated shutdown, so the new one loads the
    registered sessions and routes their OTEL records right away; a session lost to a force-kill
    (registry up to one debounce stale) comes back at its next re-arm, which is unchanged;
  - if the new copy does not answer, the hook falls back to today's shared path (spawn when no
    receiver answers hello, register with whatever answers); uploads never depend on the receiver;
  - repeated failure backs off: the per-user state counts consecutive failed replacements per
    (old `receiverVersion`, hook version), and after 3 the hook stops replacing that receiver until
    the hook version changes, logging one warning — a broken replacement never turns into a
    restart loop that keeps the receiver down.

  A receiver of the same or a newer version, or of an unknown version, is left running; a failed
  stop never fails the install or the session. "Older" means any version older than this hook,
  on every hook release (no fixed minimum version). The replacement is capped at 90 s
  (correctness over latency): the hook waits until
  the new receiver answers hello; past 90 s it stops waiting, registers with whatever receiver
  answers (or none), logs one warning and the session goes on. The `SessionStart` and
  `UserPromptSubmit` hook entries get an explicit Claude Code `timeout` above that cap (e.g.
  120 s; none is set in `hooks.json` today) wherever the hook's entries are defined, so Claude
  Code never kills the hook midway.
- **FR-7 — docs.** `INSTALL_HOOK.md` (per-user state table: what `registry.json` holds) and the KB
  article `docs/knowledgebase/otel-receiver.md` (register contract, registry, realtime target)
  describe the new behaviour; the installer docs mention the deny rules and that they do not stop
  a `Bash` `cat`. The shipped user docs are updated too — `user-docs/deployment-architecture.md`
  (item 10: the key is no longer persisted, `registry.json` holds `keyPath`),
  `user-docs/otel-architecture.md` (per-user files table) and `user-docs/connect-repository.md`
  (the deny-rule note with the `Bash` `cat` caveat) — and the in-app help is rebuilt with
  `npm run build:help`.

## Non-Functional Requirements

- No new runtime dependency; the receiver stays built-ins only.
- Resolving the key must not add a file read per OTLP request: cache by the config file
  signature, as `readRealtimeTarget` does.
- Security: the key must not appear in any file under `~/.artisyn/` and must not appear in
  `receiver.log` (as today, only a key hash may be logged).

## Acceptance Criteria

- [ ] FR-1: after a session with realtime on registers and the registry is persisted,
      `~/.artisyn/otel/registry.json` contains no API key value (scenario step greps the file for
      the key) and the entry's realtime target holds `keyPath`.
- [ ] FR-1: an entry with `keyPath` uses the key from that file even when an `apiKey` is also
      present; an entry without `keyPath` uses its `apiKey`.
- [ ] FR-2: after the receiver restarts and loads the registry, realtime records of a registered
      session still reach `/api/v2/otel-realtime` with the right key.
- [ ] FR-3: a session registered from a repo whose folder was moved, then registering again from
      the new location, routes and sends realtime from the new location.
- [ ] FR-4: a `registry.json` seeded with an old-format entry holding `realtime.apiKey` contains no
      key after the next persist, and that entry now holds `keyPath`; no persisted entry holds
      both `keyPath` and a non-empty `apiKey`.
- [ ] FR-5: the previous-release receiver loads a new-format `registry.json` (entries with
      `keyPath` and `apiKey: ""`) without an error in `receiver.log` and keeps routing records.
- [ ] FR-5: a register body from an old hook (with `realtime.apiKey`) is accepted and realtime
      works; the key is still not written to disk.
- [ ] FR-5: the previous-release hook installed in one repo and the new hook in another, sharing
      one receiver, both upload and stream realtime (the existing legacy-hook step of the
      scenario suite / big pre-prod test covers it).
- [ ] FR-5: the new hook's register body is accepted by the previous-release receiver (the new
      field is ignored, the register is not rejected); the new hook's register body holds no
      `apiKey`.
- [ ] FR-5: a repo whose key is only in the tracked `log-hub.json` still gets realtime after a
      receiver restart.
- [ ] FR-6: after install, `.claude/settings.local.json` holds the two `Read(...)` deny rules
      once; a second install does not duplicate them; user rules are kept; `.claude/settings.json`
      gets no deny rules.
- [ ] FR-6: a repo installed by the previous release (no deny rules) gets both rules in
      `.claude/settings.local.json` after the hook is updated and a session starts, without a
      re-install; a rule already present is not added twice.
- [ ] FR-8: with the previous-release receiver running, installing the new hook stops it; the next
      session runs the new receiver.
- [ ] FR-8: with the previous-release receiver running (e.g. spawned by an old-hook repo), a
      `SessionStart` of the new hook replaces it, and that session's realtime works. Two
      `SessionStart`s within 60 s restart it once. A receiver of the same version is not
      restarted. A failed stop does not fail the install or the session.
- [ ] FR-8: a replacement that does not finish within 90 s ends the wait with one warning and the
      session continues; the `SessionStart` and `UserPromptSubmit` hook entries carry an explicit
      `timeout` above 90 s.
- [ ] FR-8: with a new-hook session running, an old receiver spawned mid-session (by an old-hook
      repo) is replaced at a `UserPromptSubmit` re-arm within about one re-arm interval, and both
      sessions keep routing OTEL records without re-registering.
- [ ] FR-8: when the new receiver copy fails to start, a receiver is still answering afterwards
      and OTEL records keep flowing; after 3 consecutive failed replacements of the same old
      version the hook stops trying (one warning) until the hook version changes.
- [ ] FR-6: a session started from a subdirectory of the repo still has the `Read` of
      `log-hub.local.json` denied.
- [ ] FR-1: a new-hook session started in a nested repo / subfolder registers a `keyPath` under
      the installed root, and realtime still works after a receiver restart.
- [ ] FR-1: an old-hook register uses the register's key before a receiver restart and the key
      from the derived `keyPath` file after one.
- [ ] FR-2: a registered repo's `log-hub.local.json` is renamed away and then restored: realtime
      stops (no server request, one `receiver.log` line) and then resumes with no hook call.
- [ ] NFR security: after a new-hook register, an old-hook register with `realtime.apiKey`, a
      receiver restart and a realtime send, a recursive search of the whole `~/.artisyn/` tree
      (including `otel/receiver.log`, `repos.json`, `forward.json`, `upload/` and any registry
      `.tmp` file) finds no occurrence of the API key value.
- [ ] FR-6: a session in a linked worktree has the `Read` of the key file that `keyPath` names
      denied.
- [ ] FR-6: after uninstall, `.claude/settings.local.json` no longer holds the two `Read(...)`
      deny rules; user-written `permissions.deny` / `allow` entries are unchanged.
- [ ] FR-6: a session started with a syntactically broken `.claude/settings.local.json` leaves the
      file byte-for-byte unchanged, logs one warning and completes normally.
- [ ] FR-7: `INSTALL_HOOK.md`, `otel-receiver.md`, `user-docs/deployment-architecture.md`,
      `user-docs/otel-architecture.md` and `user-docs/connect-repository.md` describe the registry
      without the key, the forced receiver replacement and the deny rules; the in-app help is
      rebuilt.

## Common sense considerations

- `keyPath` is accepted only when absolute and ending in `.artisyn/config/log-hub.local.json`;
  otherwise the receiver ignores it and derives it from the registered `gitRoot`.
- The key cache is per `keyPath` (a map keyed by path + file signature), not the single-slot
  `rtTargetCache` of legacy mode, so repos sharing one receiver do not evict each other; a `stat`
  of the two files per resolution is allowed, a read only on a signature change.
- The realtime channel signature includes a hash of the resolved key, so fixing the key in
  `log-hub.local.json` ends an auto-disable without a re-register (as a re-register does today).
- `keyPath` may be logged in `receiver.log`; the key only as a hash.
- The deny rule strings use Claude Code path syntax that does not depend on the session's cwd
  (`~/` for `registry.json`, a repo-anchored pattern for `log-hub.local.json`); exact strings are
  fixed in the plan against the current Claude Code permission docs.
- Uninstall removes exactly the two installer-owned deny rules from `.claude/settings.local.json`
  and leaves every other rule; an emptied `permissions` object or file is handled the way
  `mergeOtelEnv` handles an emptied `env` block.
- `keyPath` root: `resolveInstalledRoot(cwd)`, the file `loadConfig` reads (FR-1).
- Old-hook register: the register's key wins in memory; a derived `keyPath` is persistence-only and
  its entry keeps the registered non-secret settings authoritative (FR-1).
- A missing or broken key file disables only that channel's realtime and recovers on its own at
  the next flush (FR-2).
- Deny rules go to the settings file of the project Claude Code loads and name the `keyPath` file
  (FR-6).
- Shipped user docs and the in-app help follow the change (FR-7, offline first).
- FR-8 shutdown is authenticated (`sharedAuthedPost`; `sendShutdown` option in `otel-restart.js`);
  the installer reuses `stopSharedReceiver`.
- FR-8 throttle: one per-user state file under `~/.artisyn/otel/`, atomic claim, removed by the last
  uninstall; a call that loses it registers with the running receiver.
- FR-8 compares versions with the existing `receiverVersion` from hello (`otel-handshake.ts`) and
  `isOlderVersion` semantics; an unknown version is not "older".
- Version bump: hook MINOR (new register field, new self-bootstrap step), installer follows
  `version.json` via `npm run build:hooks-installer`.

## Open Questions

_None._

## Notes

<!-- Append timestamped notes here as work progresses -->
- Original raw idea and the owner-decision log: `notes.md`.
- 2026-12-10: PoC [`docs/pocs/2026-12-10-1357-cc-read-deny-paths/`](../../../pocs/2026-12-10-1357-cc-read-deny-paths/README.md)
  fixed the FR-6 rule strings: absolute `Read(//d/…)` (drive case-insensitive) and `Read(~/…)` work
  on Windows; there only the launch directory's `settings.local.json` applies (subdirectory and
  worktree sessions), so the rules go to both the installed root and the launch directory. The
  current Claude Code docs say a `Read` deny also covers Bash file commands it recognises (`cat`),
  but not every Bash read (e.g. a script opening the file).
