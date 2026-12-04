---
type: "Algorithm"
title: "AgentBook MCP sign-in"
description: "Which MCP servers of a project's .mcp.json need a browser sign-in, which Claude CLI of a laptop runs it, how the authorization URL and its redirect are read from the CLI's terminal output, and how the one-shot loopback listener recognises the browser's callback."
tags: [algorithm, agentbook]
generated: { by: "claude-code", at: "2026-11-27T12:00:00+04:00" }
reviewed: no
reviewer: none
---

# AgentBook MCP sign-in

## Purpose

An HTTP MCP server with OAuth in a laptop's `.mcp.json` cannot sign in from Claude Desktop over SSH:
the laptop's Claude CLI wants a terminal, and its redirect lands on a loopback port of the
computer with the browser. AgentBook runs `mcp login <name> --no-browser` in a terminal over SSH,
opens the authorization URL in the host browser, catches the redirect on a one-shot loopback
listener and types the redirect URL into the CLI. AgentBook names no product and never handles a
token: the CLI in the laptop exchanges the code and keeps the credential in the laptop's home.

## Code

- Implementation: `agentbook/crates/core/src/mcp_signin.rs` (`mcp_candidates`, `newest_cli`,
  `extract_auth_url`, `redirect_of`, `match_callback`, `redirect_url`, `redact`, `last_lines`,
  `valid_server_name`, `needing_sign_in`, `check_auth_url`, `split_probe`, `elide_middle`, `awaiting_approval`,
  `server_host`); `agentbook/crates/core/src/claude_settings.rs` (`allow_project_server`, with the
  `parse_object` / `render` the prompt-hook merge of `crates/engine/src/context.rs` shares).
- Flow: `agentbook/crates/engine/src/mcp_signin.rs` (`McpSignIn`, ports `LaptopShell`, the
  browser opener and `allow_server`; `allow_in_laptop` is the real write); dialog: `agentbook/crates/app/src/mcp_signin.rs`.
- Twins: none.
- Test: `agentbook/crates/core/tests/algo.rs` (`agentbook_mcp_signin`); the flow with a fake CLI,
  fake browser and the real loopback listener: scenario step `mcp-signin`.

## Input and output

`input.op`: `candidates` (`text` → `names`); `server-host` (`text`, `name` → `host`); `allow` (optional `existing`
settings text, `name` → `text`, null when left alone); `cli` (`entries` → `cli`); `extract` (`output` → `url`);
`redirect` (`url` → `redirect {host, port, path, state}` or `error`); `callback` (`auth` URL,
request `line` → `result` `match` with `query` and `url`, or `notFound`); `needing` (`candidates`, optional `cache` text, `signed` as [server, ms] pairs → `names`); `redact` (`text` →
`text`); `last-lines` (`text`, `count` → `text`).

## Rules

1. Candidates: servers of `mcpServers` with `type` `http` or `sse` (any case), or with a `url`, no
   `type` and no `command`, and no `Authorization` header (any case); names must be valid (rule 9).
   Unreadable text or no `mcpServers` gives none; unknown fields are ignored. With no candidate
   the laptop's menu has no sign-in entry.
2. The CLI is the entry of `~/.claude/remote/ccd-cli/` with the highest leading version (numeric,
   a longer version beats its prefix, ties by name); entries not starting with a digit are skipped.
   With none, `claude` on PATH; with neither: "Open this laptop in Claude Desktop once, then try again."
3. The authorization URL is the first `http(s)` URL in the terminal output, once a whitespace, ESC
   or BEL follows it (the CLI wraps it in a hyperlink escape). It must be `https:` or `http:` to a
   loopback host. `check_auth_url` also refuses user information, a backslash, whitespace or control
   characters, a host other than letters, digits, dots and dashes, and more than 4096 bytes; the
   loopback host must match exactly. For `https` the host must be a DNS name: at most 253 bytes, no
   empty label, and a last label starting with a letter (so `127.1`, `2130706433` and `0x7f.0.0.1`
   are refused). A long host is shown with its middle elided on the button, whole in the dialog. A refused address is never opened or offered as a link (the
   dialog says so and only the paste field is left). The laptop is untrusted: any process of the SSH
   user can print any address, so the host is shown before anything opens.
   The listener is bound first; the browser opens only when the operator clicks "Open <host> ↗" in
   the dialog, which names the host the laptop asked for and keeps it visible while waiting.
4. `redirect_uri` must be `http://localhost:<port>/<path>` or `http://127.0.0.1:<port>/<path>`
   (port 1024..65535) and `state` must be present; both are percent-decoded. Otherwise the manual
   paste fallback is offered.
5. The listener binds `127.0.0.1:<port>` (and `[::1]` for `localhost`) for one sign-in. A request is
   the callback when it is `GET`, its path equals the redirect path and its `state` equals the
   expected one; anything else is answered 404 and the wait goes on. The callback gets a small
   static page and the full redirect URL (`http://<host>:<port><path>?<query as received>`) plus a
   newline goes to the CLI's terminal; the listener closes.
6. The CLI exits 0: "Signed in to <name>. Start a new Desktop session on this laptop to use it."
   Otherwise its last four lines, redacted.
7. Fallback (port in use, redirect not understood, browser not opened): for an address that passed
   rule 3 the dialog offers the link ("Open <host> ↗", opened on a click, never printed) and a masked field for the address the browser ended
   on, which is typed into the terminal the same way. 5 minutes or Cancel end the sign-in and the
   remote process (the SSH session closes its terminal).
8. Nothing of a query string (`code`, `state`, `code_challenge`, `client_id`) is logged, stored or
   shown: `redact` cuts every `?query` and `#fragment` to `?…` / `#…` (through escapes, up to whitespace)
   and removes terminal escapes and CRs; nothing of a sign-in goes to `state.json`.
9. A server name is `[A-Za-z0-9._-]+`, not starting with `-`, and goes to the remote command as one
   shell-quoted argument.

10. Warning on the laptop cards: Claude Code in the laptop keeps `~/.claude/mcp-needs-auth-cache.json`
    (`{"<server>": {"timestamp": <epoch ms>}}`, no secret; an internal file, so only a hint). A
    candidate server needs sign-in when it is named there and AgentBook has not signed it in on that
    laptop after its timestamp (`needing_sign_in`, in candidate order). A missing, unreadable or
    differently shaped file names nobody (no guessing from `.mcp.json`); a missing or non-numeric
    timestamp counts as 0. The poller reads the file of the SSH user in the same probe it already
    runs for a working laptop (a stopped laptop shows nothing). A successful AgentBook sign-in
    is remembered (server and time, in memory) and clears the warning at once.

Residual risk: `Include`d ssh config files of the user are not read for host-name collisions
(`agentbook-ssh-host`); the `ab-` prefix is the guard for those.

11. A CLI that answers "<name> is from .mcp.json and awaiting approval…" means the laptop has not
    allowed a project server (Claude Code counts only the laptop user's `enabledMcpjsonServers`).
    The failure text never shows the CLI's line, and the name is never read from it.
12. That refusal is asked about in the dialog, never by a terminal or a file edit: it names the
    request's server and its host (`server_host`: the host of that server's `url` in the
    `.mcp.json` of the start folder, display only, empty unless it passes the rules of
    `check_auth_url`), and offers "Allow and continue" and "Cancel". Only the click writes.
    - `allow_project_server` adds the request's server once to `enabledMcpjsonServers` in the
      laptop user's `~/.claude/settings.json`, keeping every other key; a missing file is created.
    - A file that is not a JSON object, or a key that is not an array of strings, is left alone
      and the dialog shows a plain sentence. So does a file that cannot be read.
    - The write goes through the laptop's SSH session as the file's owner: a temporary file in the
      same folder, renamed over the old one only while the file is still byte-identical to what
      was read (still missing, if it was); otherwise "changed meanwhile, try again".
    - The merged file travels as one quoted ssh argument, so a very large settings file fails
      safely instead of being cut.
    - Then the login runs again, straight into rule 3, with no second "Sign in". At most one
      approval per sign-in: a second refusal ends "AgentBook allowed <server>, but this laptop
      still does not accept it."
    - Cancel and the 5-minute limit apply while asking and write nothing. A cancel during the
      write lets the write finish.
    - `context::push` keeps every key of that file when it merges the prompt hook, so the
      approval survives each Open.

## Edge cases

- Candidates: MS-01..MS-07. CLI choice: MS-08..MS-13.
- URL in the output: MS-14..MS-18 (MS-14 is the real CLI output: hyperlink escape, colours, CRLF).
- Awaiting approval: MS-94..MS-98. Host of a project server: MS-99..MS-106. Allowed list: MS-107..MS-116. Needs sign-in (warning): MS-41..MS-57; the poller's probe split: MS-75..MS-78.
- Address and redirect checks: MS-58..MS-71; host forms MS-79..MS-90; elision MS-91..MS-93. Redaction through escapes and fragments: MS-72..MS-74.
- Redirect: MS-19..MS-28. Callback matching: MS-29..MS-36. Redaction: MS-37..MS-40.
- Real output of the CLI (2.1.330) under `ssh -tt`: `Starting authentication for "<name>"…`, `Visit
  this URL to authorize:`, the URL (an OSC 8 hyperlink: URL, BEL, coloured copy), `Waiting for
  authorization… (^C to cancel)`, then `Or paste the redirect URL here: `. Observed: it prints nothing when
  run behind `timeout` without `--foreground` (it is stopped reading the terminal).

## Examples

Rows (116): [`docs/algorithm-examples/agentbook-mcp-signin.json`](../../algorithm-examples/agentbook-mcp-signin.json) — test data for the table test; the rules above are enough to understand the algorithm.

## Mutations

- Treating `Authorization` in any case as absent -> MS-03.
- Comparing versions as text -> MS-09.
- Accepting a redirect to another host or an https redirect -> MS-21, MS-22.
- Accepting a callback with another or no `state` -> MS-31, MS-32.
- Accepting a path prefix of the redirect path -> MS-36.
- Keeping a query string in an error line -> MS-37..MS-40.
- Returning a URL still being printed -> MS-16.
- Guessing from `.mcp.json` without the cache entry -> MS-42, MS-47.
- Treating an equal sign-in time as after -> MS-49.
- Accepting `\\`, user information or a prefix of `localhost` in the address -> MS-58..MS-60, MS-67.
- Accepting a numeric host for https -> MS-79..MS-82.
- Letting a hostile cache file spoof the probe's other lines -> MS-76, MS-78.
- Showing a numeric host, user information or a backslash host for a project server -> MS-101..MS-103.
- Adding the server twice, dropping other keys or the prompt hook, or rewriting a file that is not
  an object or has a non-array list -> MS-111..MS-116.

## Where the result is visible

The laptop's "⋯" menu ("Sign in to MCP server…") and its progress dialog; afterwards a new Claude
Desktop session on the laptop finds the server signed in.
