---
type: "Algorithm"
title: "AgentBook customizations.agentbook"
description: "Reads the customizations.agentbook block of a devcontainer config (JSONC) and derives Claude's start folder per Equipment: the config's startFolder, else its own subfolder, else the stored .claude/ answer; also the host-config switch and the per-variable help and link."
tags: [algorithm, agentbook]
generated: { by: "claude-code", at: "2026-11-26T12:00:00+04:00" }
reviewed: no
reviewer: none
---

# AgentBook customizations.agentbook

## Purpose

A project's devcontainer can tell AgentBook where Claude starts, whether the host's Claude folders
are copied, and what each variable is for, without AgentBook knowing the project. The block is read
from the config file itself, so it is known when the folder is added, before Docker or the
devcontainer CLI run. A config without the block behaves exactly as before.

## Code

- Implementation: `agentbook/crates/core/src/customization.rs` (`parse`, `strip_jsonc`, `https_link`, `link_host`, `declared_first`, `env_file_path`, `env_file_names`,
  `config_holder`, `config_start`, `derive_start`, `question_due`, `host_subfolder`).
- Help text: `agentbook/crates/core/src/help_text.rs` (`help_lines`, `inline_spans`); drawn by
  `agentbook/crates/app/src/help_text.rs`.
- Twins: none.
- Test: `agentbook/crates/core/tests/algo.rs` (`agentbook_customization`).

## Input and output

- `parse` — the config file's `text` → `{startFolder, hostClaudeConfig, variables, variableOrder, envFile}`; `variables` maps
  a name to `{help, url, link}` (`link` is the url when it may be opened, else null).
- `env-names` — `text` → `{names}`; `env-path` — `shared`, `config`, `envFile` → `{path}`.
- `help-lines` — `help` → `{lines}` (text without markers); `inline` — `text` → `{spans}` as `[kind, text]`; `link-host` — `link` → `{host}`; `order` — `names`, `declared` → `{order}` (indices).
- `holder` — a `config` path (relative to the shared folder) → `{holder}`.
- `question` — `inUse`, `undecided`, `needed` (booleans) → `{due}`: whether the `.claude/` question is asked.
- `host` — `shared` host path and `subfolder` → `{path}`: the config's folder on the host.
- `start` — `config` (absent: standard Equipment), the config's `text` and the stored `claude`
  answer → `{dir, source}` (`equipment` or `claude`), `dir` null while undecided.

## Rules

1. The text is JSON with `//` and `/* */` comments and trailing commas allowed. Unreadable text, no
   `customizations.agentbook` object, or an unknown key gives the defaults for that key: no start
   folder, host copy on, no variables.
2. `startFolder` is a path relative to the holder folder: `\` becomes `/`, empty and `.` segments
   are dropped (`"."` = the holder itself, `""`). An absolute path (leading `/` or `\`, a drive) or one
   with a `..` segment is ignored.
3. `hostClaudeConfig` is off only for the boolean `false`.
4. `variables.<NAME>`: `help` and `url` are trimmed strings; empty or non-string values are dropped;
   a variable with neither is not listed. Unknown keys are ignored.
5. A url is a link only when it starts with `https://` (any case) and has a host and no whitespace;
   anything else is shown as text.
6. The holder of a config is the path before its first `.devcontainer` or `.devcontainer.json`
   segment; a path with neither is held by its own folder. `""` is the shared folder itself.
7. Start folder: when the chosen config has a `startFolder`, it wins: `<holder>/<startFolder>` (no
   `.claude/` scan, no question). A config in a subfolder without `startFolder` starts in its
   holder folder, the same way.
8. Otherwise (a root config without `startFolder`, or the standard Equipment) the stored `.claude/`
   answer applies (normalized); with none the start is undecided.
9. The `.claude/` question is due when the Equipment in use sets no start folder. At add and at
   engine start it waits only on the standard Equipment while an offered subfolder config declares
   a `startFolder`; with none declaring one it is asked as always. Choosing Equipment never waits.
   Get a laptop opens a waiting question without blocking; with no answer Claude starts at the
   folder root. Open never asks.
11. Variables are shown in the order the file declares them (`variableOrder`, only those listed by
    rule 4); the dialog puts these first (`declared_first`), then the other variables as before.
12. `help` is shown line by line (`help_lines`): each newline is a line; a line starting `N. ` is a
    step and `- ` a bullet, both with a hanging indent; a `- ` bullet directly after a numbered step
    or another nested bullet is nested under that step; a line starting `! ` is a caution; a run of
    blank lines is one gap. The first line, when plain, is the summary and is drawn a little larger.
17. Inline styles in a line (`inline_spans`): `**text**` is strong (an action or label), a backtick
    pair is code (an exact value). A pair needs text between its markers and works inside a word;
    an unmatched or empty pair is shown literally. Styles do not nest: inside one span the other
    marker is literal. No other markup. A line without markers is one plain span.
13. A link reads "Open <host> ↗", the host without userinfo, port, path, query or fragment.
14. `envFile` (optional) is a path relative to the holder folder, with the `startFolder` path rules
    (`\` becomes `/`, no `..`, not absolute, no drive or UNC; `.` and non-strings are ignored). Absent
    key: behaviour as before.
15. The env file's host path is the holder folder's host path plus `envFile` (`env_file_path`); it
    stays inside the shared folder by rule 14.
16. The names with a non-empty value are read from it (`env_file_names`): dotenv lines `KEY=value`,
    optional `export `, blank lines and `#` comment lines skipped, CRLF and a BOM accepted, `KEY=`
    and `KEY=""` empty, an unquoted `#` after a space starts a comment, a quote left open runs over
    the next lines, the later line of a name wins, invalid names skipped. Values are never kept.
10. The config's folder on the host is the shared path joined with the subfolder, using the
   separator of the shared path (no trailing separator).

## Edge cases

- Defaults: CU-01..03. JSONC and `.`: CU-04, CU-05. Rejected start folders: CU-06..10.
- Host switch: CU-04, CU-11, CU-12. Unknown keys and variables: CU-13..15.
- Holders: CU-16..23. Start folder: CU-24..30, CU-47, CU-48. Comments and strings: CU-31..33, CU-42..46.
- Question: CU-34..38. Host path: CU-39..41. Declared order: CU-49, CU-50, CU-54. `envFile` path: CU-55..63; host path: CU-64, CU-65; names: CU-66..73. Help lines: CU-51, CU-52, CU-88..93. Inline styles: CU-74..87. Link host: CU-53, CU-94.

## Examples

Rows (94): [`docs/algorithm-examples/agentbook-customization.json`](../../algorithm-examples/agentbook-customization.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Treating any non-true `hostClaudeConfig` as off -> CU-11.
- Accepting `..` or an absolute `startFolder` -> CU-06..10.
- Linking an `http:` or `javascript:` url -> CU-14.
- Stored answer winning over the config -> CU-24.
- Dropping the stored answer when the config has none -> CU-27.
- Cutting at `//` inside a string -> CU-05, CU-33.
- Waiting although no offered config declares a start -> CU-34.
- Waiting on project Equipment that sets no start -> CU-36.
- Ignoring the holder folder of a subfolder config without `startFolder` -> CU-47, CU-48.
- Treating an escaped quote as the end of a string -> CU-42.
- Sorting variables alphabetically -> CU-49.
- Accepting an `envFile` that leaves the holder folder -> CU-57..60.
- Counting `KEY=` or `KEY=""` as a value -> CU-66; ignoring a later empty line -> CU-71.
- Treating `10.5` or `-x` as a step -> CU-52.
- Nesting inline styles or reading a marker inside code -> CU-82, CU-83.
- Hiding a literal unmatched marker -> CU-76, CU-80.
- Trailing comma kept before a comment and brace -> CU-31, CU-32.

## Where the result is visible

The folder header ("Agent starts in"), the `ssh_folder` of the `claude://` link, the host Claude
folders in a laptop's `~/.claude`, and the help lines in the Variables dialog.
