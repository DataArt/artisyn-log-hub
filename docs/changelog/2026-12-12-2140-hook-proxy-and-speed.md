# Hook 5.1.0: corporate proxy support and a faster per-tool-call hook

- The hook now reaches Log Hub through the proxy set in `HTTPS_PROXY` / `HTTP_PROXY` (honouring `NO_PROXY`); a local server is always reached directly.
- The hook that runs after every tool call is about 2.5× faster: it no longer runs the same `git` command six times.
- Skill, command and agent descriptions saved with Windows line ends, or written as YAML blocks, now show correctly in System Context.
- `log-hub.json` files saved with a UTF-8 byte-order mark are read instead of being rejected; the installer no longer loses their settings.
