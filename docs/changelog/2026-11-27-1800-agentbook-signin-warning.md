# AgentBook: a warning when an MCP server needs sign-in

A working laptop shows "Sign in needed: <server>" (card and folder list) when Claude Code in it
reports that an MCP server of its start folder needs a sign-in; clicking the name opens the
sign-in. The hint comes from Claude Code's `mcp-needs-auth-cache.json` in the laptop, read by the
poller's existing probe, and clears when AgentBook completes the sign-in.
