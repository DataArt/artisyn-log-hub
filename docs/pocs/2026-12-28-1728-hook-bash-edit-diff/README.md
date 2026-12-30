# Does the hook receive the file diff of a shell command

Serves the count of files changed by shell commands:
[shell-file-changes](../../knowledgebase/algorithms/shell-file-changes.md). No task folder.

## Question

Claude Code puts `bashEditDiff` into the transcript of the root session and of `Task` sub-agents, but
workflow-agent transcripts have no `toolUseResult`. Does the `PostToolUse` hook get the diff there?

## How to run

Needs a logged-in `claude` CLI (2.1.269+) and spends a few cents:

```sh
node run.mjs
```

It starts one headless session with `bashEditDiffEnabled: true` and a hook that writes the shape of
each result (never its content) to `out/events.jsonl`.

## Result

Yes. With Claude Code 2.1.352, haiku, about $0.02, all three calls had the diff:

| Caller | `agent_type` | `bashEditDiff` | Changed lines |
|---|---|---|---|
| Root session | none | `files`, `moreFiles`, `changedFiles` | 1 |
| Task sub-agent | `general-purpose` | the same | 1 |
| Workflow agent | `workflow-subagent` | the same | 1 |

So the hook can report shell changes of workflow agents, which the transcript cannot. The run was in
`bypassPermissions` mode; without that mode or the setting, Claude Code records no diff.
