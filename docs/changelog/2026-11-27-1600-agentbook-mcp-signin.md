# AgentBook: sign in to an MCP server of a laptop

A laptop's "⋯" menu has "Sign in to MCP server…" for the servers of its start folder's `.mcp.json`
that need a browser sign-in (http or sse, no `Authorization` header). AgentBook runs the laptop's
Claude CLI `mcp login` in a terminal over SSH, opens the sign-in page in the host browser, catches
the redirect on a one-shot loopback listener and hands it to the CLI; no token passes through
AgentBook and no query string is logged or shown. A paste fallback covers a busy port.
