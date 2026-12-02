---
type: "Task"
title: "Skills Served by MCP Servers (Claude Code 2.1.332)"
description: "Recognise Claude Code 2.1.332 MCP-server skills (`server:skill`) as their own skill source instead of a plugin skill — in transcripts, OTEL, the hook's harness snapshot and every skill listing — tested with a fixture MCP server serving two skills and an add(a, b) tool"
---

# 2026-11-28: Skills Served by MCP Servers (Claude Code 2.1.332)

**Status:** todo
**Priority:** medium
**Type:** feature
**Module(s):** hook | server | client
**Owner:** denis.tsyplakov
**Created:** 2026-11-28
**Tracker:** GH-184 https://github.com/DataArt/artisyn-log-hub/issues/184

## Description

Raw idea (from the 2026-11-28 morning check):

> Support Claude Code 2.1.332 skills served by MCP servers (beta, named `server:skill` in the /
> menu, same shape as plugin skills `plugin:skill`). Find out how such a skill shows up in the
> transcript (Skill tool_use input.skill), in OTEL (skill events, plugin.name / skill_name
> attributes) and in the hook's harness snapshot (skills are read from disk: .claude/skills +
> plugin.json — MCP skills have no files on disk, so they likely miss the skill catalog, sysctx
> anatomy and startup recommendations while still taking context). Today the skill source is only
> project | plugin (db_state.sql:274), so a `server:skill` looks like a skill of plugin `server`.
> Decide and implement a distinct `mcp` source (NULL for old hooks stays valid — backward
> compatibility), correct attribution in Harness usage and wherever skills are listed. Testing:
> needs a test MCP server (Node, fixture) that serves two skills and one tool `add(a, b)` — the
> tool is not really needed for this task, it is there for completeness of testing (MCP tool call
> next to MCP skills in the same session).

Claude Code changelog, 2.1.332: "Added skills from MCP servers (beta). They show as `server:skill`
in the `/` menu; other skills keep their names."

What Log Hub does today:

- Harness usage takes the Skill tool's `input.skill` verbatim (`docs/knowledgebase/harness-usage-tab.md:41`),
  so an MCP skill is shown, but it cannot be told apart from a plugin skill.
- The skill source vocabulary is `project | user | plugin | org-synced` (hook `harness-snapshot.js`,
  `skill-catalog.js`; server `harness-snapshot.ts`, `artisyn-extractor.ts`,
  `harness-elements-writer.ts`, `harness-usage.service.ts`, schema comment; client `api.ts`,
  `session-log/types.ts`, `sysctx-anatomy-constants.ts`, `prompt-turn-helpers.tsx`;
  `packages/recommendations`). `org-synced` is the precedent
  for a source whose listed name is `<prefix>:<name>`.
- The harness snapshot builds the skill list from disk — `.claude/skills`, user skills and
  `plugin.json` (`docs/knowledgebase/algorithms/harness-snapshot.md`), so MCP skills are absent from
  the skill catalog and the sysctx anatomy tab. Startup recommendation rule 12 `plugin-skills`
  counts only `source === 'plugin'` entries, so MCP skills are absent from it, not misattributed.
- `harness_elements` already has an `mcp_server` column (tools only today) and a `varchar(16)`
  `source` with no CHECK constraint, so `mcp` needs no migration.

How Claude Code 2.1.332 serves MCP skills (PoC
[docs/pocs/2026-11-28-1253-mcp-served-skills/](../../../pocs/2026-11-28-1253-mcp-served-skills/README.md)):

- Only on a "modern" MCP connection (protocol `2026-07-28`, stateless `server/discover` probe, no
  `initialize`) whose server declares `capabilities.extensions["io.modelcontextprotocol/skills"]`.
  Methods `skills/list` / `skills/get`; an entry is `{ uri: …/<name>/SKILL.md, frontmatter: { name,
  description }, resources: [{ uri, digest, size }] }`; the SKILL.md body comes via
  `resources/read`. A legacy-era server never gets `skills/list`.
- Gated by a beta flag (off on the PoC account), plan (Pro / Max; Team / Enterprise only with
  managed `disableDirectMcpSkills: false`) and org policy. With a gate off the model may still read
  SKILL.md through `ListMcpResourcesTool` / `ReadMcpResourceTool` — Log Hub sees ordinary tool
  calls, not a skill.
- Transcript (from the binary): an invoked MCP skill inserts a meta message with
  `mcpSkill: { server: { name, … }, version, uri, name }`; the `skill_listing` attachment is built
  from the same command list. OTEL `skill_activated` carries `skill.source`, but `skill.name` is
  reduced to `custom_skill`.

## Functional Requirements

- **FR-1 Research.** Protocol, gates and the flag-off behaviour are settled by the PoC. Remaining:
  one real Claude Code ≥ 2.1.332 session with the MCP-skills gates on, recording the transcript
  (`skill_listing` names / content, Skill `tool_use` `input.skill`, the `mcpSkill` meta message),
  OTEL (`skill_activated` `skill.source` / `skill.kind`) and whether MCP skill descriptions take
  startup context through `skill_listing`. Findings go to the task's `research/` folder; the
  captured lines, anonymised, become scenario fixtures
  (`tests/scenarios/fixtures/mcp-skills/*.transcript.jsonl`, rows in `fixtures/otel/otel-lines.ts`).
- **FR-2 Distinct source.** A skill served by an MCP server gets its own source value `mcp`, never
  `plugin` — a fifth value in every place the source vocabulary lives (see Description). Inventory
  row: `harness_elements` `kind='skill'`, `source='mcp'`, `name` = the full `<server>:<skill>` as the
  transcript reports it, `mcp_server` = the server name (column comment widened to skills). No
  migration, no backfill: attribution applies to newly ingested data only, existing rows keep NULL,
  no OTEL re-projection (`OTEL_PROJECTION_FULL_REQUEUE_BELOW` unchanged). NULL stays valid and means
  "older hook / older Claude Code did not report it".
- **FR-3 Hook / snapshot.** The hook learns MCP skills only from passive sources it already reads:
  the transcript (`mcpSkill` meta message, `skill_listing` attachment) through its incremental
  cursor. It never connects to or queries an MCP server for skills. Snapshot entries for them carry
  `source: 'mcp'` and the server name; no file `path` / `body` on disk (exact entry shape is fixed
  in the plan). The hook API change is additive: older servers ignore the new value, older hooks
  keep working against the new server.
- **FR-4 Attribution in views.** Harness usage, the sysctx anatomy / skill catalog, the prompt-turn
  skills section and the OTEL "Skill" dimension show an MCP skill as an MCP skill (badge
  `MCP · <server>`, not a fake plugin `<server>`). Rule 12 `plugin-skills` keeps not counting them.
- **FR-5 Classification.** A skill's source is decided in this order: the transcript `mcpSkill`
  marker / the session snapshot's entry for that exact name; otherwise a `<prefix>` equal to an MCP
  server of the session snapshot and to no plugin → `mcp`; a prefix equal to a plugin → `plugin`;
  anything else (or both) → "source not reported". Never default to `plugin` from the name shape.
  This rule gets an algorithm doc in `docs/knowledgebase/algorithms/` with rows in
  `docs/algorithm-examples/`.
- **FR-6 Test MCP server.** Extend the existing stdio fixture `writeFakeMcpServer`
  (`tests/scenarios/helpers/hook-process.ts`) instead of adding a new one: answer `server/discover`
  (2026-07-28), declare the skills extension, serve **two skills** (`greet`, `summarize`) via
  `skills/list`, `skills/get`, `resources/read`, and **one tool `add(a, b)`** returning the sum — as
  the PoC's `fixture-mcp-server.mjs` does. The tool is there so MCP-tool and MCP-skill attribution
  are checked side by side. No Python (repo tooling rule).
- **FR-7 Gap note.** When a session from a hook with this change has a Skill invocation
  `<server>:<skill>` whose prefix is an MCP server of that session and there is no `mcpSkill`
  marker or listing entry for it, the UI shows "MCP skill — source not captured" naming why. Older
  hook sessions keep the neutral "not reported" with no MCP-specific note.

## Acceptance Criteria

- [ ] FR-1: `research/findings-1.md` shows real samples (transcript lines, OTEL attributes) of both
      test skills and of the `add` tool call, taken from Claude Code ≥ 2.1.332 with the MCP-skills
      gates on, and the same lines exist as anonymised scenario fixtures.
- [ ] FR-2: a session that used an MCP skill stores `source='mcp'` and `mcp_server` for it; a
      session uploaded by an older hook still shows NULL / "not reported" without errors; no
      migration and no reprocessing on first start after the upgrade.
- [ ] FR-3: the harness snapshot of the fixture session lists both MCP skills with source `mcp`;
      the hook opens no connection to the MCP server for this.
- [ ] FR-4: in Harness usage, the sysctx / skill views and the prompt-turn skills section both test
      skills appear as `MCP · <server>`, not as skills of a plugin named after the server; rule 12
      does not count them (algorithm row in `startup-recommendations.json`).
- [ ] FR-5: a plugin skill `adlc-lh:tracker` and an MCP skill `<server>:<skill>` in the same session
      are classified differently; the classification rows cover marker, snapshot, prefix-only,
      plugin, both-match and unknown cases.
- [ ] FR-6: the extended fixture answers `server/discover`, lists two skills and serves `add`;
      `add(2, 3)` returns `5`.
- [ ] FR-7: a recorded session with a `<server>:<skill>` Skill call and no marker shows the
      "source not captured" note; an older-hook session does not.
- [ ] Tests follow the test policy: a step in an existing scenario (grep `tests/scenarios/` —
      candidates: `hook/s-hook-01`, `hook/s-hook-09`, `ingest/s-ingest-02`, which already use MCP
      fixtures), algorithm rows if `harness-snapshot` / `startup-recommendations` rules change, a
      contract row only if a route changes.

## Wireframes

![System context anatomy — MCP-served skills in the Skills listing and MCP servers drill-downs](wireframes/sysctx-mcp-skills.svg)

![Harness usage — MCP skill vs plugin skill vs MCP tool](wireframes/harness-usage-mcp-skills.svg)

![Recommendations — MCP server skills grouped by server, not as a plugin](wireframes/recommendations-mcp-skills.svg)

## Common sense considerations

- MCP skill protocol: `server/discover` (2026-07-28) + `capabilities.extensions["io.modelcontextprotocol/skills"]` + `skills/list` / `skills/get` / `resources/read` (PoC).
- The FR-6 fixture extends `writeFakeMcpServer`; no new fixture file (extend before add).
- Real FR-1 captures become anonymised scenario fixtures; scenarios never run a real Claude Code.
- Storage: `harness_elements` `source='mcp'`, full `<server>:<skill>` name, server in `mcp_server`; no migration.
- `mcp` is added as a fifth source value everywhere the vocabulary lives, following `org-synced`.
- Classification order: `mcpSkill` marker / snapshot entry → MCP-server prefix → plugin prefix → "not reported"; never `plugin` by default.
- The hook reads only passive transcript sources and never probes MCP servers for skills (a probe would list skills Claude Code itself does not load while a gate is off).
- The "source not captured" note appears only for hooks with this change and a `<server>:<skill>` call with no marker (FR-7).
- A disconnected or gated server contributes no MCP skills (Claude Code loads none); a server with zero skills shows nothing extra; a used skill missing from the listing still shows as `mcp`, marked "not in startup listing".
- Forward-only: no backfill, no OTEL re-projection, no DB dump needed on upgrade.
- There is no skill filter on the session list; FR-4 covers the views that exist. Rule 12 already excludes non-`plugin` sources and gets a confirming algorithm row.

## Open Questions

- FR-1 needs one capture with the MCP-skills gates on (beta flag in rollout, Pro / Max plan, or
  Team / Enterprise with managed `disableDirectMcpSkills: false`); the PoC account has the flag
  off. Is there such an account to capture on, or do we build the fixtures from the binary-derived
  shapes now and confirm them with a real capture later?
- A plugin and an MCP server with the same name serving a same-named skill collide on the
  `harness_elements` unique key (repo_id, kind, name). Is it enough to keep one row and show a
  "plugin or MCP server" warning naming both (no migration), or should the identity include the
  source (unique-index migration)? Claude Code itself refuses an ambiguous prefix among connected
  MCP servers, so this is rare.
- Should startup recommendations get a new rule for MCP-server skills (grouped by server, with the
  context cost from `skill_listing` — as the recommendations wireframe shows), or only keep them out
  of rule 12 in this task?

## Notes

<!-- Append timestamped notes here as work progresses -->
