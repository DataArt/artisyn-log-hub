# Laptops

A laptop is the agent's own computer for one shared folder. A folder can have any number of
laptops; only your computer's memory limits how many work at once.

## Open laptop

**Open laptop** opens Claude Desktop on the laptop. A sleeping laptop is woken up first. AgentBook
also refreshes the laptop's instructions for the agent, your skills, agents and commands (copied
from your `~/.claude` folder — never your sign-in), and its Variables.

## Sleep and Wake up

AgentBook never puts a laptop to sleep by itself.

- **Sleep** stops a working laptop. Files and what the agent installed stay. If Claude Desktop is
  still connected, AgentBook asks first: the sessions disconnect, the agent stops mid-task, and
  programs it left running (servers, builds) stop.
- **Wake up** starts a sleeping laptop without opening Claude Desktop. **Open laptop** wakes it and
  opens Desktop.

Laptops keep working when you close AgentBook. A laptop that was stopped outside AgentBook (for
example after a restart of your computer or of Docker) shows as Sleeping.

## Sessions

The card shows how many Claude Desktop sessions are attached to a laptop. The number counts open
connections; only "none" versus "some" is exact.

## Rename

Click **✎ rename** (or **Rename** in the **⋯** menu). The name is only for you: the laptop keeps its
internal id, so renaming never brings back Claude's trust question. Two laptops of one folder with
the same name get a short note, not a block.

## Another laptop like this

Opens **Get a laptop** filled in from an existing laptop: the same shared folder, given folders and
their modes, and Equipment. It copies the setup only — the new laptop starts fresh, with nothing the
agent installed, no sessions and no chat history. Variables set "Only for one laptop" are copied
too; the dialog names them before you confirm.

## Ports

A server the agent starts on a laptop (a dev server, an API) opens in your browser only through a
**forwarded port**: `localhost:5173` on your computer reaches port 5173 inside the laptop. The
**Ports** part of the laptop card lists them; click an address to open it.

- A project whose `.devcontainer` lists `forwardPorts` gets those by default.
- **Ports…** adds, changes or removes them. Leave "On this computer" empty to use the same port.
  Two laptops cannot use the same port of your computer at once: give the second one another
  port (for example 15173 for 5173).
- Ports are forwarded while the laptop works and AgentBook is open. Changing them does not restart
  the laptop.
- "Another program on this computer uses this port" means something else on your computer already
  listens there; pick another port.

The agent sees the same list with `ws ports` and gives you the right address.

## Sign in to an MCP server

A project's `.mcp.json` can list an MCP server that needs a browser sign-in. Claude Desktop cannot
open the browser for a laptop, so the laptop's **⋯** menu has **Sign in to MCP server…** (shown when
the laptop works and its start folder has such a server). AgentBook shows the host the laptop asked
you to sign in at and opens it in your browser when you click **Open <host>**; check that it is the
host you expect, because the laptop chooses it. AgentBook takes you back when you are done and
finishes the sign-in in the laptop. Start a new
Desktop session on the laptop afterwards. The laptop keeps the sign-in in its home folder; AgentBook
sees no token.

If the sign-in fails with "This project has not approved the MCP server …", the project has not
approved its `.mcp.json` servers. AgentBook does not approve servers for you. Add the server to the
project's `.claude/settings.json` (on your computer, in the shared folder) and try again:

```json
{
  "enabledMcpjsonServers": ["<server>"]
}
```

When Claude Code in a working laptop reports that one of these servers needs a sign-in, the laptop
shows **⚠ Sign in needed: <server>** (on its card and in the folder list); click the name to sign in.
It disappears when the sign-in succeeds. It relies on a file Claude Code keeps in the laptop, so it
can be missing before the first Desktop session; the **⋯** menu entry is always there.

If the browser cannot be sent back to AgentBook (its port is busy), the dialog shows the sign-in
link and a field: sign in there and paste the address your browser ended on. If the menu entry is
missing, the laptop must be working and Claude Desktop must have opened it once.

## What a laptop keeps

The laptop's home folder is kept for its whole life (also when it sleeps, is updated or gets a new
folder). Everything outside it — system packages, `/usr`, `/etc`, `/tmp` — may be lost when the
laptop restarts with changes (giving a folder, Update laptop, a moved folder). The agent is told so.

## Remove laptop

**Remove laptop** (in the **⋯** menu) deletes the laptop and everything the agent installed on it,
and forgets its name, given folders and its own variables. It never touches your folders. There is
no separate reset: to start clean, remove a laptop and get a new one.
