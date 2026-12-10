---
type: "Design Principles"
title: "Technical Design Principles"
description: "Cross-cutting technical rules for every Log Hub component (server, client, hook, installer): upgrade forward on rollout — a new version brings the scripts and data it owns up to date whenever that is safe."
tags:
  - architecture
  - compatibility
  - upgrade
  - hook
  - installer
generated: { by: "claude:claude-opus-5-5", at: "2026-12-10T14:00:00+04:00" }
---

# Technical Design Principles

Cross-cutting technical rules. Product rules (show, don't limit; observe, don't block) live in the
product KB, `docs/product-kb/design-principles.md`. Backward compatibility with older installed
versions is a standing rule in `CLAUDE.md` (Compatibility) and, for hook-facing routes and payloads,
in [Hook API Versioning](hook-api-versioning.md).

## 1. Upgrade forward on rollout

When a new version lands — install, hook update, the hook's self-bootstrap, server start — it brings
every script and every piece of data it owns up to the latest version, whenever that can be done
safely. Old formats are read and converted at rollout; they are not left to linger until the user
happens to re-install.

What that covers:

- **Processes and copies** — an older running process or an older copy of a script is replaced,
  e.g. an older shared OTEL receiver, an older `~/.artisyn/otel/bin/`.
- **State files** — rewritten into the current format at the next write, including dropping data an
  older version should not have persisted (e.g. an API key in `~/.artisyn/otel/registry.json`).
- **Settings** — settings the new version needs are added (e.g. Claude Code `permissions.deny`
  rules), merged into what is there.

What "safely" means:

- **Never downgrade.** A newer process, copy or file format than this version is left alone.
- **Only what Log Hub owns.** Never touch what the user wrote or what belongs to another tool;
  merge, never overwrite.
- **Fail open.** A failed upgrade step is logged and never breaks the session, the install or the
  request; the next rollout or session tries again.
- **Older versions still read it.** Other repos and other users may run an older version against
  the same files or the same server for a long time, so an upgraded file or payload stays readable
  by them (backward compatibility still applies).
- **Bounded.** Repeated triggers (every `SessionStart`, several repos at once) are idempotent or
  throttled so they cannot race or loop.
