# Artisyn Log Hub for VS Code

Run a local Artisyn Log Hub, connect your workspace folders to it and watch live Claude Code
telemetry without leaving VS Code.

- **Local server & projects** view: asks for the email you use with Log Hub first, then shows
  whether a local Log Hub answers on `logHub.url` (default `http://localhost:5003`), its version,
  and whether Docker with Compose v2 is available.
- **Live** view: a tree of the live Claude Code sessions in the repositories of this window, with
  their cost; a click shows one in full in an editor tab. Open Log Hub in the browser for the rest.
- Install, update and stop a local Log Hub through the release kit; **Try update** for a Log Hub
  you run with your own Docker Compose file.

A local install needs Docker. The extension works with a Log Hub in `AUTH_MODE=none`; a Log Hub
that uses sign-in is used in the browser.

License: MIT.
