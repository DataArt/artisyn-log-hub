# AgentBook: a workspace's devcontainer can set where Claude starts

AgentBook offers devcontainers found in subfolders of the shared folder as Equipment (building from
that folder, mounting the whole shared folder) and honours the `customizations.agentbook` block of
the chosen config: `startFolder` (no `.claude/` question; a subfolder config without it starts Claude in its own folder), `hostClaudeConfig: false` (host skills,
agents and commands are not copied) and per-variable help with an `https:` link in Variables.
A folder that does not use the block behaves as before. The `.claude/` question waits only on the standard Equipment while a subfolder config declares a `startFolder`, and then it comes when you get a laptop; it never blocks Get a laptop or Open.
