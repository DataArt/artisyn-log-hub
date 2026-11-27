# AgentBook: stricter MCP sign-in, probe and env-file reads

The MCP sign-in shows the host the laptop asked for and opens the browser only on a click; an
address with user information, a backslash or odd characters is never opened, and the redirect port
must be 1024 or higher. Query strings and fragments are cut from every message, even through
terminal escapes. The poller reads at most 64 KiB of the laptop's auth cache and trusts only the
probe output before it. An env file that is a symlink out of the shared folder gives no names.
Cancel and the timeout close the sign-in's port at once. Net production size of the branch since
its base: see the merge request.
