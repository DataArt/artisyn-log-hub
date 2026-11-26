# AgentBook: a workspace's devcontainer can set where Claude starts

AgentBook offers devcontainers found in subfolders of the shared folder as Equipment (building from
that folder, mounting the whole shared folder) and honours the `customizations.agentbook` block of
the chosen config: `startFolder` (no `.claude/` question), `hostClaudeConfig: false` (host skills,
agents and commands are not copied) and per-variable help with an `https:` link in Variables.
