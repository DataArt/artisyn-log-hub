---
type: "Algorithm"
title: "Hook user state bootstrap"
description: "The pure decisions of the hook per-user state bootstrap: which OTEL port a new port.json gets, whether the hook copies its receiver into bin/, whether a session may write the Log Hub OTEL keys into the user settings, whether it replaces an older shared receiver, and which Read deny rules it merges into settings.local.json."
tags: [algorithm, hook, otel]
generated: { by: "claude-code", at: "2026-12-12T23:30:00+04:00" }
reviewed: no
reviewer: none
---

# Hook user state bootstrap

## Purpose

Since hook `4.0.0` the hook itself creates the per-OS-user state under `~/.artisyn/otel/` on the
first `SessionStart` in a home (and the installer runs the same code through the bootstrap CLI).
Three decisions in it are pure and must be the same on every machine: the port a new `port.json`
gets (it must match a Log Hub endpoint the user already has, or be a fresh free port), whether a
hook may overwrite `bin/` (never with an older copy, so mixed hook versions keep the newest
receiver), and whether a session may write the OTEL keys into the user's Claude Code settings
(never over a foreign collector, a managed policy or a broken file). Since hook `4.1.0` two more:
whether a hook stops an older shared receiver and starts its own copy (never a same-version or newer
one, at most once a minute per OS user, and not again after repeated failures), and which `Read`
deny rules it merges into `.claude/settings.local.json` so Claude Code's `Read` tool cannot open
the files that hold or name the repo's API key.

## Code

- Implementation:
  - `hook/.claude/telemetry_tool/user-state-bootstrap.js` — `chooseOtelPort`,
    `binUpgradeDecision`, `parseVersion`, `decideReceiverReplace` (hook 4.1.0, constants
    `RECEIVER_REPLACE_THROTTLE_MS` = 60000, `RECEIVER_REPLACE_MAX_FAILURES` = 3; callers
    `claimReceiverReplace` / `recordReceiverReplaceResult`, used by `otel-register.js`),
    `denyRuleStrings` and `mergeDenyReadRules` (hook 4.1.0, `DENY_REGISTRY_READ_RULE`; caller: the
    deny-rule step of `bootstrapUserState`) (constants `OTEL_PORT_MIN` = 25000, `OTEL_PORT_MAX` =
    65535, `OTEL_PORT_RANGE` = 40536, `PROBE_STEP` = 7919, `OTEL_MAX_PROBES` = 1000,
    `OTEL_FALLBACK_PORT` = 25317, `BIN_FILES`). Caller: `bootstrapUserState` (session mode from
    `lifecycle-hook.js` `SessionStart`, installer mode from the `--installer` CLI).
  - `hook/.claude/telemetry_tool/user-otel-settings.js` — `decideSessionSettingsWrite`,
    `hasConnectionKey`. Caller: `applySessionUserSettings`.
- Twins: the port walk is the JavaScript successor of the installer's former `resolveSharedOtelPort`
  / `allocateOtelPort` (`artisyn-hooks-installer/src/install.ts`), which was deleted in 4.0.0: the
  installer now runs the hook's bootstrap. See
  [../twins-and-cross-cutting-rules.md](../twins-and-cross-cutting-rules.md). `denyRuleStrings` has
  a twin in the installer's uninstall rule-shape matcher (`install.ts`), which removes exactly the
  two shapes it produces.
- Test: `hook/.claude/telemetry_tool/__tests__/hook-user-state-bootstrap.algo.test.js`.
- Design: task `docs/tasks/done/2026-12-09-team-manager-co-owner/` (FR-10, FR-11, FR-15), task
  `2026-12-10-receiver-registry-no-apikey` (FR-6, FR-8); [../otel-receiver.md](../otel-receiver.md).

## Input and output

Every row has `input.kind`:

| `kind` | Call | Compared |
|---|---|---|
| `port` | `chooseOtelPort({pin, userLogsEndpoint, origin, shift, i})` | `{source, port}` in full |
| `bin` | `binUpgradeDecision(binVersion, filesComplete, hookVersion)` | `{decision}` |
| `settings` | `decideSessionSettingsWrite({valid, forwardMode, foreignPresent, hasConnectionKey: hasConnectionKey(userEnv), managed})` | `{decision}` |
| `replace` | `decideReceiverReplace({receiverVersion, hookVersion, state, now})`; `state` is the raw `receiver-replace.json` content (`null` = no file) | `{decision}` |
| `deny` | `rules = denyRuleStrings(keyPath)`, then `mergeDenyReadRules(settings, rules)` | `{rules, changed, next, invalid?}` in full; the test also checks `settings` is not mutated |

`origin` is the random start of the walk, `shift` the bootstrap's extra offset, `i` the probe
index. The probe itself (bind plus loopback round-trip) is I/O and is not in the rows: the caller
asks for candidates `i = 0, 1, ...` until one is free, `OTEL_MAX_PROBES` are spent, or (session
mode) the time budget runs out.

## Rules

1. **Port candidate** (`chooseOtelPort`), first match wins:
   - 0. `pin` (the repo-local `otelPortPin`, written by `--otel-port`) when it is an integer in
     `1..65535` → `{source: 'pin', port: pin}`. A pin is used as given, even below 25000.
   - 1. `userLogsEndpoint` (the user-level `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`), trimmed, matches
     `http(s)://127.0.0.1|localhost:<n>/v1/logs` and `n` is in `[OTEL_PORT_MIN, OTEL_PORT_MAX]` →
     `{source: 'endpoint', port: n}`. Another host, another path or a port below 25000 is not a
     Log Hub endpoint.
   - 2. Otherwise `{source: 'allocate', port: OTEL_PORT_MIN + ((origin + shift + i × PROBE_STEP) mod OTEL_PORT_RANGE)}`.
     `PROBE_STEP` is coprime with `OTEL_PORT_RANGE`, so the walk visits every port of the range
     once before repeating.
2. **`bin/` copy** (`binUpgradeDecision`); versions are `MAJOR.MINOR.PATCH` compared part by part
   as numbers, a `-pre` / `+build` suffix ignored; first match wins:
   - (a) the hook's own version is unreadable → `keep`;
   - (b) `bin/version.json` is newer than the hook → `keep` (never downgrade, even when `bin/` is
     incomplete; the newer hook repairs it);
   - (c) `bin/` is incomplete (a `BIN_FILES` entry missing) or its version is missing / unreadable
     → `copy`. `BIN_FILES` (hook 5.2.0) is `core.js`, `otel-receiver.js`,
     `otel-ensure-receiver.js`, `version.json`, written in that order (`version.json` last), so a
     standalone-receiver `bin/` of hook 5.1.x or older (no `core.js`) reads as incomplete;
   - (d) `bin/` is older than the hook → `copy`;
   - (e) otherwise (same version, complete) → `keep`.
3. **Session settings write** (`decideSessionSettingsWrite`), first match wins:
   - (1) the user settings file is not valid JSON (or has a wrong-typed known key) → `invalid-json`;
   - (2) `forwardMode` (the mode in `forward.json`) is `keep`, or the file exists but does not
     parse (`unreadable`) → `already-set`. No file (`null`), `none`, `proxy` and `replace` go on to
     the next rules. Since hook `4.3.1`: `forward.json` lives in the OS home and every
     `CLAUDE_CONFIG_DIR` profile of that home shares it. Before 4.3.1 the file being there was
     enough to skip the write, so only the first profile got the keys. Now a session in a profile
     without an endpoint fills it. An existing `forward.json` is never rewritten;
   - (3) a foreign collector is configured → `foreign` (the hook only warns, naming the installer);
   - (4) a connection key is set in the user scope → `already-set`. Connection keys are
     `OTEL_EXPORTER_OTLP_ENDPOINT` and the logs, metrics and traces `..._ENDPOINT` keys; a blank or
     whitespace value does not count;
   - (5) the managed settings pin or disable an OTEL signal → `managed`;
   - (6) otherwise → `write` (keys, backup and `forward.json` `mode:'none'`).
4. **Older receiver replacement** (`decideReceiverReplace`, hook 4.1.0); `state` is normalised
   first (anything that is not an object, a non-positive / non-number `lastAttemptAt`, non-integer
   failure counts → the empty state); first match wins:
   - (a) either version is not `MAJOR.MINOR.PATCH` (parsed as in rule 2), or the receiver is
     not older than the hook (same, newer, unknown) → `skip-not-older`;
   - (b) `failures["<receiverVersion>|<hookVersion>"]` ≥ 3 → `skip-backoff` (the counter is per
     pair, so a newer hook tries again);
   - (c) `0 ≤ now − lastAttemptAt < 60000` → `skip-throttled` (a `lastAttemptAt` in the future
     does not throttle);
   - (d) otherwise → `replace`.
5. **Deny rule strings** (`denyRuleStrings`, hook 4.1.0; the two token rules since the `loghub-api`
   skill): `Read(~/.artisyn/otel/registry.json)`, `Read(<abs>)` for the `keyPath` (the installed
   root's `.artisyn/config/log-hub.local.json`), `Read(~/.artisyn/log-hub-pat.local)`, and
   `Read(<abs>)` for `log-hub-pat.local` in the folder of `keyPath`. `<abs>` is Claude Code's
   absolute-path rule form: `\` becomes `/`, repeated `/` collapse, then `//` + the path without
   its leading `/`; a Windows drive `D:\x` becomes `//d/x` (only the drive letter lower-cased). A
   relative or empty `keyPath` → the two `~/` rules only.
6. **Deny rule merge** (`mergeDenyReadRules`): a `permissions` that is not an object, or a
   `permissions.deny` that is not an array → `changed: false` with `invalid` naming it (the caller
   warns once and does not write). Otherwise the rules not yet in `deny` are appended in order, never
   duplicated; every other key and the existing rules, in their order, are kept. Nothing missing →
   `changed: false` and the caller does not rewrite the file.

## Edge cases

- Pin wins over an endpoint: UB-01. A pin below the allocation range: UB-02. Range top: UB-03.
- Unusable pins (out of range, a string, not an integer, 0): UB-04, UB-05, UB-06, UB-07.
- Endpoint via `localhost`, with whitespace: UB-08, UB-09.
- Not a Log Hub endpoint (low port, remote host, metrics path): UB-10, UB-11, UB-12.
- Walk steps and wrap: UB-13, UB-14, UB-15, UB-18; top of range and wrap to the bottom: UB-16, UB-17.
- `bin/` older / same / incomplete / missing: UB-19, UB-20, UB-21, UB-22.
- Never downgrade, also when incomplete: UB-23, UB-24, UB-26; numeric minor compare: UB-25.
- Unreadable `bin/` version, pre-release suffix, unreadable hook version: UB-27, UB-28, UB-29.
- `bin/` without `core.js` is incomplete: UB-67; a newer complete set with `core.js` is kept: UB-68.
- Settings: write UB-30; precedence UB-31 (invalid first), UB-32 (forward before foreign), UB-33
  (foreign before connection and managed), UB-34 (connection before managed); generic and traces
  endpoints UB-35, UB-36; blank value UB-37; non-endpoint keys UB-38; managed UB-39; another
  profile's `forward.json` (`none`, `proxy`) does not block UB-62, UB-63; `replace` with an endpoint
  UB-64; `none` with a foreign collector UB-65; unreadable `forward.json` UB-66.
- Replacement: older UB-40; same, newer, unknown UB-41, UB-42, UB-43; numeric compare UB-44;
  pre-release suffix UB-45; throttle on both sides of 60 s UB-46, UB-47; future timestamp UB-48;
  back-off below and at 3 UB-49, UB-50; back-off before throttle UB-51; per-pair counter UB-52;
  garbage state UB-53.
- Deny rules: Windows and POSIX `keyPath` UB-54, UB-55; already present UB-56; one missing UB-57;
  relative `keyPath` UB-58; mixed separators UB-59; wrong-typed `permissions` / `deny` UB-60,
  UB-61.

## Examples

`port` rows give the five `chooseOtelPort` inputs (absent = `undefined`); `bin` rows the three
arguments of `binUpgradeDecision` (or, instead of `filesComplete`, a `binFiles` list the test checks
against `BIN_FILES`); `settings` rows the decision flags plus a `userEnv` object that
the test turns into `hasConnectionKey` first; `replace` rows the versions, the raw state and `now`
(epoch ms); `deny` rows a `keyPath` and the parsed `settings.local.json`.

Rows (68): [`docs/algorithm-examples/hook-user-state-bootstrap.json`](../../algorithm-examples/hook-user-state-bootstrap.json) — test data for the table test; each row's `note` derives `expected` from the rules above.

## Mutations

- "Pin limited to the allocation range [25000, 65535]" → UB-02.
- "Endpoint port accepted below 25000 (a foreign local collector adopted as ours)" → UB-10.
- "Endpoint rule reads any `/v1/*` path" → UB-12.
- "Walk without the modulo (port above 65535)" → UB-15, UB-17.
- "Versions compared as strings" → UB-25.
- "Incomplete `bin/` always copied, even when newer" → UB-24.
- "`core.js` left out of `BIN_FILES`" → UB-67.
- "Foreign collector checked before `forward.json`" → UB-32; "managed checked before the
  connection keys" → UB-34.
- "Any `forward.json` blocks the write" (the pre-4.3.1 bug: only the first `CLAUDE_CONFIG_DIR`
  profile gets the keys) → UB-62, UB-63; "an unreadable `forward.json` treated as absent" → UB-66.
- "A same-version receiver restarted" (every session would restart it) → UB-41; "a newer receiver
  replaced by an older hook" (ping-pong) → UB-42; "unknown version treated as older" → UB-43;
  "replacement versions compared as strings" → UB-44.
- "Throttle window inclusive at 60 s" → UB-47; "back-off counter shared across hook versions" →
  UB-52; "no back-off" → UB-50.
- "Drive letter kept upper-case / backslashes kept" → UB-54; "user deny rules replaced" → UB-55;
  "rule appended again on every run" → UB-56, UB-57; "a wrong-typed `deny` overwritten" → UB-61.

## Where the result is visible

- `~/.artisyn/otel/port.json` `port` and the port in the user settings endpoints;
  `hook.log` `result` / `warn` lines of `user-state-bootstrap.js`.
- `~/.artisyn/otel/bin/version.json` after sessions of hooks of different versions.
- `~/.artisyn/otel/receiver-replace.json` and the shared receiver's `receiverVersion` in its hello
  after a newer hook's `SessionStart`.
- `permissions.deny` of `.claude/settings.local.json` in the installed root (and a subdirectory or
  worktree launch dir).
- The user settings (`~/.claude/settings.json` or `$CLAUDE_CONFIG_DIR`): OTEL keys written, or
  left byte-identical with one `warn`.
