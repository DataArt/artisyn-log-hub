# Groundwork for the VS Code extension

- The server can be embedded by the Log Hub VS Code extension: framed Live and session list pages
  (`#/embed/live`, `#/embed/sessions`), a session page with `panes=0` that shows only the session,
  repository lookup by folder, and sign-in from VS Code on another machine through the browser
  (PKCE, a revocable `vscode` API key).
- `/health/version` reports `capabilities` and a VS Code API version (`vscodeApi`), so newer
  extensions keep working with older servers.
- The release carries an early extension build (`artisyn-log-hub-vscode-0.0.1.vsix`) for testing; it
  is not listed in the marketplaces yet.
