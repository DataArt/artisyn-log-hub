---
type: "Task"
title: "One Shared OTEL Receiver per OS User, Not per Home Folder"
description: "Two home folders of one OS user can end up on the same OTEL receiver port and lose OTEL; make the receiver state per OS user (or self-heal the port)."
---

# 2026-12-11: One Shared OTEL Receiver per OS User, Not per Home Folder

**Status:** todo
**Priority:** low
**Type:** bug
**Module(s):** hook, artisyn-hooks-installer
**Owner:** denis.tsyplakov
**Created:** 2026-12-11
**Tracker:** GH-241 https://github.com/DataArt/artisyn-log-hub/issues/241

## Description

One shared OTEL receiver per OS user, not per home folder. Problem: `~/.artisyn/otel/` (port.json,
token, receiver, forward.json, repos.json, upload queue) resolves from `os.homedir()`
(`HOME` / `USERPROFILE`). A user who switches `HOME` before starting Claude Code therefore gets one
receiver per home folder, each on its own port. Two homes can end up on the same port:

1. Home A's receiver idle-exits, and home B allocates and probes that now-free port.
2. One `CLAUDE_CONFIG_DIR` is used from two `HOME`s. `chooseOtelPort` rule 1 adopts the port of its
   endpoint without probing it (`user-state-bootstrap.js`).
3. A repo `otelPortPin` (`--otel-port`) is used by two homes. Rule 0 applies, and installer mode
   also re-pins an existing `port.json` from the saved pin.

The second home then gets `409 owner-mismatch`, which becomes `port-conflict`, and its OTEL is lost
until the other receiver stops. Its sessions cannot register with the other home's receiver.
Records without the `artisyn.repo` tag expire from the pending spool after 5 min. That tag comes
only from the project mirror, which only Claude Code before 2.1.282 reads.

Hook 4.3.1 only improved the warning text (`portConflictAdvice` in `otel-register.js`) and
documented the limitation (`user-docs/otel-architecture.md`, "Several Claude Code profiles").
S-INST-01 step 6k, sub-step d, covers the warning.

Idea: anchor the per-user state at the real OS user home (`os.userInfo().homedir`), so every `HOME`
and `CLAUDE_CONFIG_DIR` profile of one OS user shares one receiver, one port and one token. This
needs a test override for the scenario fake homes, a migration from the HOME-based state dirs, and
compatibility with older hooks and receivers. Alternative: self-heal. On `owner-mismatch`,
re-allocate this home's port, rewrite `port.json` and re-point the owned endpoint keys in each
profile. Low priority; fix "some day".

## Functional Requirements

- FR-1: All home folders (`HOME` / `USERPROFILE` switches) and all `CLAUDE_CONFIG_DIR` profiles of
  one OS user end up exporting OTEL to a receiver that accepts and routes their sessions. Either one
  shared per-OS-user receiver, or each home on a port no other live Log Hub receiver holds.
- FR-2: A home whose recorded port is held by another home's live receiver must not stay broken
  until that receiver stops. It either shares that receiver (per-OS-user state) or moves itself to a
  free port (self-heal), with a `hook.log` line naming what happened.
- FR-3: A repo `otelPortPin` used from two homes no longer makes both claim one port, or the
  conflict is shown with a fix that does not make it worse.
- FR-4: Existing installs keep working through the change. Older hooks and receivers that still use
  `HOME`-based `~/.artisyn/otel/` are migrated or coexist (backward compatibility, CLAUDE.md
  "Hook API").
- FR-5: The scenario suite can still isolate fake homes (an explicit override when the state is no
  longer taken from `HOME`).

## Acceptance Criteria

- [ ] AC-1 (FR-1, FR-2): home A's receiver on port P stops idle, home B gets P, then home A starts a
  session again. From the next session on, both homes' sessions get OTEL in the OTEL tab. Scenario
  step, extending S-INST-01 6k.
- [ ] AC-2 (FR-1): one `CLAUDE_CONFIG_DIR` used from two `HOME`s gets OTEL in both homes from the
  next session on.
- [ ] AC-3 (FR-3): with `otelPortPin` set in the repo and two homes, either both work or `hook.log`
  names the pin as the cause with a fix that does not pin every home to the same port.
- [ ] AC-4 (FR-4): a home bootstrapped by hook 4.3.x keeps its OTEL after the upgrade, with no
  manual step.
- [ ] AC-5 (FR-5): scenario fake homes stay isolated from the developer's real home.

## Notes

<!-- Append timestamped notes here as work progresses -->
