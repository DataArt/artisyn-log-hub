---
type: "Research"
title: "PoC: skills served by MCP servers in Claude Code 2.1.332"
description: "How Claude Code 2.1.332 fetches skills from an MCP server (protocol, gates) and what of it reaches the transcript and OTEL"
tags: [poc, mcp, skills, hook, otel]
generated: { by: "claude-opus-5-5", at: "2026-11-28T13:20:00+03:00" }
---

# PoC: skills served by MCP servers (Claude Code 2.1.332)

Task: [2026-11-28-mcp-server-skills](../../tasks/todo/2026-11-28-mcp-server-skills/requirements.md)

## Question

1. Which MCP protocol method / capability does Claude Code 2.1.332 use to get skills from an MCP
   server, and what must a served skill look like? (needed for the FR-6 fixture)
2. What of an MCP skill reaches the places Log Hub reads: the transcript, OTEL, the user's disk?
   (decides FR-3: hook can see MCP skills, or the gap is shown in the UI)

## How to run

From this folder (Node ≥ 22; installs Claude Code 2.1.332 locally into `node_modules/`, the
global install is not touched; each run spends a few cents of real Claude credits):

```sh
npm install
node run.mjs <label> "<prompt>"     # one real `claude -p` session against fixture-mcp-server.mjs
node inspect.mjs <label>            # skill listing, Skill / MCP tool_use, OTEL events of that run
node scan-binary.mjs "<needle>"     # print strings around <needle> in the Claude Code binary
```

`run.mjs` writes into `run/<label>/` (gitignored): `mcp-traffic.jsonl` (every JSON-RPC message the
fixture server saw / sent), `otel.jsonl` (OTLP/HTTP JSON bodies from a local receiver; the OTEL env
goes through `--settings` so user-settings OTEL endpoints do not override it), `stream.jsonl`,
`debug.txt` and a copy of the session `transcript.jsonl`.

Files: `fixture-mcp-server.mjs` (stdio MCP server: `server/discover`, legacy `initialize`,
`tools/list` + `add(a, b)`, `skills/list`, `skills/get`, `resources/list` / `resources/read` for
two skills `greet` and `summarize`), `run.mjs`, `inspect.mjs`, `scan-binary.mjs`.

## Result

### 1. Protocol (from the 2.1.332 binary, confirmed on the wire)

- MCP skills exist **only on a "modern" connection** (MCP protocol `2026-07-28`). Claude Code first
  sends a stateless probe `server/discover` with
  `_meta["io.modelcontextprotocol/protocolVersion"] = "2026-07-28"`; a server that answers it
  (`{ supportedVersions: ["2026-07-28"], capabilities, serverInfo }`) is used with no `initialize`.
  A server that does not answer is used in the legacy era (`initialize` 2025-11-25) and
  **`skills/list` is never sent** (debug: `skills/list not sent: this connection is not known to
  use MCP protocol version 2026-07-28 or later`). Run `r1` (no `server/discover`) and run `r2`
  (with it: `protocolEra: "modern"`) show both paths; `add(2, 3)` returned `5` on both setups.
- The server declares the skills extension:
  `capabilities.extensions["io.modelcontextprotocol/skills"] = {}`.
- Methods: `skills/list` (`{ cursor? }` → `{ skills: Entry[], nextCursor? }`) and `skills/get`
  (`{ uri }` → `{ skill?: Entry }`). An entry:
  `{ uri: "<scheme>://<host>/…/<name>/SKILL.md", frontmatter: { name, description, … },
  resources: [{ uri, digest: "sha256:<hex>", size }] }` — `name` is kebab-case ≤ 64, equal to the
  directory's last URI segment; `resources` must include the SKILL.md itself; `"dynamic"`
  resources are declined. The SKILL.md body is fetched with `resources/read` and checked against
  `size`, `digest` and the listed frontmatter. Limits: 512 entries' files, 16 MiB per skill,
  SKILL.md ≤ 1 MB, 512 KiB of entries per connection.
- The command name is `<server>:<skill>`; a loaded MCP skill is archived on the user's disk under
  `~/.claude/mcp-skill-archives/<server>--<skill>--<hash>/<digest>/SKILL.md`.
- Gates (all must pass): GrowthBook flag `tengu_wiggly_crystal` (beta rollout, **off** for the
  account this PoC ran on — `~/.claude.json` caches `"tengu_wiggly_crystal": false`); plan
  Pro / Max; on Team / Enterprise only when managed settings set `disableDirectMcpSkills: false`;
  off for HIPAA / ZDR orgs and for servers behind a gateway / proxy. With the flag off the client
  does not even advertise the extension in its own capabilities (it sends only
  `io.modelcontextprotocol/tasks`).

### 2. What Log Hub can see

Observed (run `r2`, flag off — the state most users will be in during the beta):

- No skill named `fixture:*` appears anywhere: not in the `skill_listing` attachment, not as a
  Skill `tool_use`, not in OTEL. The model still reached the skill text by itself through the
  built-in tools `ListMcpResourcesTool` → `ReadMcpResourceTool` (`uri: skill://fixture/greet/SKILL.md`),
  so Log Hub sees ordinary tool calls, never a skill. OTEL for the MCP tool:
  `tool_name: "mcp_tool"`, `tool_parameters: {"mcp_server_name":"fixture","mcp_tool_name":"add"}`,
  `mcp_server_scope: "dynamic"` — the existing MCP-tool attribution path works unchanged.

From the binary (flag on; not observable on this account):

- **Transcript.** Invoking an MCP skill (Skill tool `input.skill = "<server>:<skill>"` or the slash
  command) inserts a meta user message carrying
  `mcpSkill: { server: { name, source, scope, pluginSource, serverType, serverId }, version, uri,
  summary, name }` (version = the SKILL.md digest). That field is an explicit, passive marker the
  hook can read with its existing incremental transcript cursor — no name parsing needed. The
  `skill_listing` attachment (`names`, `digests`, `content`) is built from the same command list,
  so MCP skills are expected there by name.
- **OTEL.** `skill_activated` carries `skill.source` and `skill.kind`, but `skill.name` is reduced
  to `"custom_skill"` for anything that is not built-in, bundled or an official-marketplace
  plugin — an MCP skill's name never reaches OTEL; only its source does.
- **Permissions.** An MCP skill asks for approval before it loads unless an allow rule names it
  (`<server>:<skill>` or `<server>:<skill>@sha256:<digest>`), so a denied MCP skill is a separate
  case from a denied tool.

### Conclusions for the task

- FR-6 fixture: extend the existing stdio fixture with `server/discover`, the skills extension,
  `skills/list`, `skills/get` and `resources/read` exactly as `fixture-mcp-server.mjs` does.
  Scenarios never run a real Claude Code, so the transcript side must be a recorded fixture.
- FR-3: the hook must not probe MCP servers for skills — beyond the extra round-trips, it would
  list skills that Claude Code itself does not load whenever a gate is off (the common case
  today). The passive sources are the transcript `mcpSkill` marker (and the `skill_listing`
  names); the "not captured" note is needed only when neither is present.
- FR-1 still needs one real capture with the flag on (a Pro / Max account in the rollout) to
  confirm the exact `skill_listing` and `skill.source` values; everything else above is enough to
  design and plan.
