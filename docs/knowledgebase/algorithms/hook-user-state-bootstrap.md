---
type: "Algorithm"
title: "Hook user state bootstrap"
description: "The pure decisions of the hook 4.0.0 per-user state bootstrap: which OTEL port a new port.json gets, whether the hook copies its receiver into bin/, and whether a session may write the Log Hub OTEL keys into the user settings."
tags: [algorithm, hook, otel]
generated: { by: "claude-code", at: "2026-12-09T18:00:00+04:00" }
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
(never over a foreign collector, a managed policy or a broken file).

## Code

- Implementation:
  - `hook/.claude/telemetry_tool/user-state-bootstrap.js` — `chooseOtelPort`,
    `binUpgradeDecision`, `parseVersion` (constants `OTEL_PORT_MIN` = 25000, `OTEL_PORT_MAX` =
    65535, `OTEL_PORT_RANGE` = 40536, `PROBE_STEP` = 7919, `OTEL_MAX_PROBES` = 1000,
    `OTEL_FALLBACK_PORT` = 25317, `BIN_FILES`). Caller: `bootstrapUserState` (session mode from
    `lifecycle-hook.js` `SessionStart`, installer mode from the `--installer` CLI).
  - `hook/.claude/telemetry_tool/user-otel-settings.js` — `decideSessionSettingsWrite`,
    `hasConnectionKey`. Caller: `applySessionUserSettings`.
- Twins: the port walk is the JavaScript successor of the installer's former `resolveSharedOtelPort`
  / `allocateOtelPort` (`artisyn-hooks-installer/src/install.ts`), which was deleted in 4.0.0: the
  installer now runs the hook's bootstrap. See
  [../twins-and-cross-cutting-rules.md](../twins-and-cross-cutting-rules.md).
- Test: `hook/.claude/telemetry_tool/__tests__/hook-user-state-bootstrap.algo.test.js`.
- Design: task `docs/tasks/todo/2026-12-09-team-manager-co-owner/` (FR-10, FR-11, FR-15);
  [../otel-receiver.md](../otel-receiver.md).

## Input and output

Every row has `input.kind`:

| `kind` | Call | Compared |
|---|---|---|
| `port` | `chooseOtelPort({pin, userLogsEndpoint, origin, shift, i})` | `{source, port}` in full |
| `bin` | `binUpgradeDecision(binVersion, filesComplete, hookVersion)` | `{decision}` |
| `settings` | `decideSessionSettingsWrite({valid, forwardPresent, foreignPresent, hasConnectionKey: hasConnectionKey(userEnv), managed})` | `{decision}` |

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
     → `copy`;
   - (d) `bin/` is older than the hook → `copy`;
   - (e) otherwise (same version, complete) → `keep`.
3. **Session settings write** (`decideSessionSettingsWrite`), first match wins:
   - (1) the user settings file is not valid JSON (or has a wrong-typed known key) → `invalid-json`;
   - (2) `forward.json` exists → `already-set`;
   - (3) a foreign collector is configured → `foreign` (the hook only warns, naming the installer);
   - (4) a connection key is set in the user scope → `already-set`. Connection keys are
     `OTEL_EXPORTER_OTLP_ENDPOINT` and the logs, metrics and traces `..._ENDPOINT` keys; a blank or
     whitespace value does not count;
   - (5) the managed settings pin or disable an OTEL signal → `managed`;
   - (6) otherwise → `write` (keys, backup and `forward.json` `mode:'none'`).

## Edge cases

- Pin wins over an endpoint: UB-01. A pin below the allocation range: UB-02. Range top: UB-03.
- Unusable pins (out of range, a string, not an integer, 0): UB-04, UB-05, UB-06, UB-07.
- Endpoint via `localhost`, with whitespace: UB-08, UB-09.
- Not a Log Hub endpoint (low port, remote host, metrics path): UB-10, UB-11, UB-12.
- Walk steps and wrap: UB-13, UB-14, UB-15, UB-18; top of range and wrap to the bottom: UB-16, UB-17.
- `bin/` older / same / incomplete / missing: UB-19, UB-20, UB-21, UB-22.
- Never downgrade, also when incomplete: UB-23, UB-24, UB-26; numeric minor compare: UB-25.
- Unreadable `bin/` version, pre-release suffix, unreadable hook version: UB-27, UB-28, UB-29.
- Settings: write UB-30; precedence UB-31 (invalid first), UB-32 (forward before foreign), UB-33
  (foreign before connection and managed), UB-34 (connection before managed); generic and traces
  endpoints UB-35, UB-36; blank value UB-37; non-endpoint keys UB-38; managed UB-39.

## Examples

`port` rows give the five `chooseOtelPort` inputs (absent = `undefined`); `bin` rows the three
arguments of `binUpgradeDecision`; `settings` rows the decision flags plus a `userEnv` object that
the test turns into `hasConnectionKey` first.

Rows (39): [`docs/algorithm-examples/hook-user-state-bootstrap.json`](../../algorithm-examples/hook-user-state-bootstrap.json) — test data for the table test; each row's `note` derives `expected` from the rules above.

## Mutations

- "Pin limited to the allocation range [25000, 65535]" → UB-02.
- "Endpoint port accepted below 25000 (a foreign local collector adopted as ours)" → UB-10.
- "Endpoint rule reads any `/v1/*` path" → UB-12.
- "Walk without the modulo (port above 65535)" → UB-15, UB-17.
- "Versions compared as strings" → UB-25.
- "Incomplete `bin/` always copied, even when newer" → UB-24.
- "Foreign collector checked before `forward.json`" → UB-32; "managed checked before the
  connection keys" → UB-34.

## Where the result is visible

- `~/.artisyn/otel/port.json` `port` and the port in the user settings endpoints;
  `hook.log` `result` / `warn` lines of `user-state-bootstrap.js`.
- `~/.artisyn/otel/bin/version.json` after sessions of hooks of different versions.
- The user settings (`~/.claude/settings.json` or `$CLAUDE_CONFIG_DIR`): OTEL keys written, or
  left byte-identical with one `warn`.
