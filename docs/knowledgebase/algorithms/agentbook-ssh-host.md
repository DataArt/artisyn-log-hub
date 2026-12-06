---
type: "Algorithm"
title: "AgentBook SSH host names"
description: "The friendly SSH host name of a laptop, ab-<folder>-<laptop>, that Claude Desktop shows: how the slugs are made, how a free name is chosen against other laptops and the user's own ssh config, and why it is chosen once."
tags: [algorithm, agentbook]
generated: { by: "claude-code", at: "2026-11-27T13:00:00+04:00" }
reviewed: no
reviewer: none
---

# AgentBook SSH host names

## Purpose

Claude Desktop shows the SSH host of a session ("… on sbx-4w5rbsxs"). A laptop's host is now
`ab-<folder>-<laptop>` (for example `ab-transform-1`), which says which shared folder and laptop it
is. The internal alias `sbx-<id>` stays and still resolves, so sessions Desktop remembers under the
old host keep working.

## Code

- Implementation: `agentbook/crates/core/src/ssh_host.rs` (`slug`, `friendly_alias`, `config_hosts`);
  `Laptop::ssh_host` in `state.rs`.
- Call sites: `agentbook/crates/engine/src/ssh.rs` (`host_name`, `alias_block`) and the Desktop link
  in `lifecycle.rs`.
- Twins: none.
- Test: `agentbook/crates/core/tests/algo.rs` (`agentbook_ssh_host`).

## Input and output

`input.op`: `slug` (`text`, `max` → `slug`); `alias` (`folder`, `laptop` names, `id`, `taken` →
`alias`); `hosts` (`text` of a user's ssh config → `hosts`).

## Rules

1. A slug has lower-case ASCII letters and digits; every other run of characters (spaces,
   punctuation, non-ASCII) is one `-`; no leading or trailing `-`; cut to at most 24 characters.
2. Name: `ab-<folder slug>-<laptop slug>`. The folder is the shared folder's name. The laptop part is
   its name's slug, with the default "Laptop N" shortened to `N`. An empty folder slug gives
   `folder`, an empty laptop slug `laptop`.
3. When the name is taken (compared without case) the first four characters of the laptop's id are
   added, then the whole id, then `-2`, `-3`, …. Taken means: every other laptop's host and internal
   alias, and the host names in the user's own `~/.ssh/config`.
4. The name is chosen once, when the laptop's SSH block is first written, and stored as `alias` in
   `state.json`. Renaming the laptop, or removing and adding its folder, does not change it; a
   removed laptop frees its name.
5. The user's `Host` lines are read from `~/.ssh/config` only (patterns with `*`, `?`, `!` are
   skipped; names are lowercased); `Include`d files are not followed, the `ab-` prefix is the guard
   for those (accepted residual risk).
6. The block is `Host <friendly> sbx-<id>`; its markers, `HostKeyAlias` and known_hosts file stay on
   the internal alias. A laptop made before this existed gets its name at its next start and then
   answers to both names; its old sessions keep resolving. Tunnels and the MCP sign-in keep using
   the internal alias.
7. The Desktop link and the name shown use only `[a-z0-9-]`, so they need no escaping.

## Edge cases

- Slugs: SH-17..SH-21 (SH-05..SH-10 inside names). Defaults and number: SH-01, SH-02.
- Collisions: SH-11..SH-15. User's hosts: SH-22..SH-24.

## Examples

Rows (24): [`docs/algorithm-examples/agentbook-ssh-host.json`](../../algorithm-examples/agentbook-ssh-host.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Keeping upper case or non-ASCII characters -> SH-04, SH-06.
- Not cutting a long name -> SH-07, SH-08.
- Comparing taken names with case -> SH-14.
- Reusing a taken name -> SH-11..SH-13.
- Reading patterns or comments as hosts -> SH-22, SH-23.

## Where the result is visible

Claude Desktop's session list and the "on <host>" line of its dialogs; `ssh <host>` in a terminal.
