# OTEL collection architecture

Claude Code can export OpenTelemetry (OTEL) data: every model call with its tokens and cost, every
tool call, and — with traces on — the whole tree of a turn, including subagents. Log Hub turns that
stream into the OTEL tabs of a session, a repository and a team. This page explains how the data
gets from Claude Code to those tabs when you work in many repositories at once.

![Team OTEL tab: cost, calls and cache by member and model, with the "Sessions with OTEL" coverage tile](images/otel-team-tab.svg)

![Session OTEL tab: the trace of every turn — model calls, tools and subagents — with cost and timing](images/otel-session-tab.svg)

*Illustrations of the [OTEL tab](otel-tab.md) with OTEL switched on (wireframes, not real data).*

## The big picture

```text diagram=otel-overview
 Developer machine (one OS user)
 ┌───────────────────────────────────────────────────────────────────────┐
 │ Claude Code sessions        Shared OTEL receiver       Per-repo data  │
 │  shop-api    ──┐  OTLP       127.0.0.1:<port>      ┌─► shop-api/…/otel│
 │  web-ui      ──┼──────────►  loopback only     ────┼─► web-ui/…/otel  │
 │  billing-svc ──┘                │                  └─► billing-svc/…  │
 │                                 └ ─ ─► your own collector (proxy mode) │
 └───────────────────────────────────────────────────────────────────────┘
        each repo's folder ═══ upload / realtime, with that repo's API key ═══► Log Hub server
```

- Claude Code sends OTLP (OTEL over HTTP, JSON) to **one receiver per OS user** (per home folder,
  see [Several Claude Code profiles](#several-claude-code-profiles)), on a loopback port
  (`127.0.0.1`) that the installer picks once and remembers in `~/.artisyn/otel/port.json`. Nothing
  listens on the network.
- The receiver works out which repository each record belongs to and writes it into **that
  repository's own folder**. From there the hook uploads it with that repository's own server URL
  and API key, the same way it uploads the session transcript.
- When you already export OTEL to a collector of your own, the receiver can also **forward every
  request to it unchanged** (proxy mode, see below), so you do not have to choose between the two.

## One receiver for all your repositories

Claude Code reads its OTEL endpoint from your user settings (`~/.claude/settings.json`), which are
the same for every project. So every session on your machine, in any repository, exports to the
same port, and one receiver serves them all.

```text diagram=otel-receiver-lifecycle
 session starts in any repo
        │
        ▼
 hello on the per-user port ── valid answer ──► register the session ──► receiver serves every repo
        │                                                                     │
    no answer                                                     10 min without OTEL traffic
        ▼                                                                     ▼
 start a receiver from THIS repo's hook copy                     idle-exit, registry saved to
        │                                                         ~/.artisyn/otel/registry.json
 hello within 2 s? ── no ──► status "receiver-down" (port-conflict)          │
        └── yes ──► register                       next session, any repo ◄──┘
```

- **Whoever comes first starts it.** The first session that finds no receiver starts one from its
  own copy of the hook, and every other repository then uses that receiver until it stops after 10
  idle minutes (or a newer hook replaces it, below). The next session, in any repository, starts it
  again.
- **Deleting or moving a repository breaks nothing.** The running receiver has already loaded its
  code and keeps all of its state in `~/.artisyn/otel/`, not in the repository it was started from.
  Data for a repository that no longer exists is dropped with one log line; the others carry on.
- **An older receiver is replaced (hook 4.1).** When a session starts, or you send a prompt, and
  the running receiver is older than the hook, the hook stops it and starts its own copy, waiting
  up to 90 seconds for it to answer. It tries at most once a minute per OS user and gives up on a
  version pair after 3 failures; the session goes on with whatever receiver answers. A receiver of
  the same or a newer version is never touched, and hooks before 4.1 never stop one. Installing or
  upgrading the hook does the same.
- **Older hooks keep working.** A hook before 2.30.0 still runs its own receiver per project on its
  own port, side by side with the shared one.
- **It runs even with OTEL off (hook 3.0.0).** The receiver is also the background uploader of your
  session logs (see [Background log uploads](#background-log-uploads)), so every repository starts
  it, including one with `otelEnabled: false` — that repository's OTEL records are still dropped.
  It does not idle-exit while an upload is running or waiting for a retry.

## Several Claude Code profiles

Some people keep several Claude Code profiles and pick one when they start Claude Code. There are
two ways to do that. Which one you use decides whether the profiles share a receiver.

```text diagram=otel-profiles
 home folder A  (one ~/.artisyn/otel/, port.json = 41234)
 ┌─────────────────────────────────────────────────────────────────┐
 │ CLAUDE_CONFIG_DIR=~/.claude-a ── settings.json → 127.0.0.1:41234 ─┐
 │ CLAUDE_CONFIG_DIR=~/.claude-b ── settings.json → 127.0.0.1:41234 ─┼─► one receiver :41234
 │ (no variable)   ~/.claude     ── settings.json → 127.0.0.1:41234 ─┘   serves every profile
 └─────────────────────────────────────────────────────────────────┘
 home folder B  (its own ~/.artisyn/otel/, port.json = 52817)
 ┌─────────────────────────────────────────────────────────────────┐
 │ ~/.claude (of this HOME)      ── settings.json → 127.0.0.1:52817 ──► its own receiver :52817
 └─────────────────────────────────────────────────────────────────┘
   both receivers run side by side; each refuses the other HOME's hooks
```

- **The receiver and its port belong to the OS home folder, not to the profile.** Its state is in
  `~/.artisyn/otel/`, where `~` is your `HOME` (`USERPROFILE` on Windows). `CLAUDE_CONFIG_DIR`
  only moves Claude Code's own folder (`settings.json`, transcripts, plugins).
- **Switching `CLAUDE_CONFIG_DIR` (same home): same receiver, same port.** Say the installer ran
  with profile A and the receiver listens on port 41234. You then start Claude Code with
  `CLAUDE_CONFIG_DIR` pointing at profile B. The hook does not start a second receiver. It writes
  the same Log Hub OTEL keys, with port 41234, into profile B's `settings.json`, so B's sessions
  export to the receiver that is already there. That receiver serves every profile and every
  repository of the home, and sorts the records by session as usual.
- **Switching `HOME`: a receiver of its own.** A different home folder has its own
  `~/.artisyn/otel/`. The first session there picks its own free port (52817 in the picture),
  starts its own receiver with its own secret, and writes that port into the `settings.json` of
  the profile it runs with. The two receivers run side by side. Each refuses requests from the
  other home's hooks, because their secrets differ.
- **The first session in a new profile has no OTEL yet.** Claude Code reads its settings only when
  it starts. So the keys the hook writes during that first session take effect from the next one.
  `hook.log` says so in one line, and for that one session the OTEL tab says OTEL is not
  configured.
- **The repository keeps no per-home port.** Every home remembers its own port in its own
  `port.json`. The port in the repository's `.claude/settings.local.json` is only read by Claude
  Code before 2.1.282. Such a version would send the second home's data to the first home's port,
  and the hook log warns about this. Update Claude Code if you use several home folders.
- **Where the installer writes.** The installer writes into `$CLAUDE_CONFIG_DIR/settings.json` only
  if the variable is set in the shell where you run it, otherwise into `~/.claude/settings.json`.
  It prints the exact file it changed. Any other profile is filled by its own first session (hook
  4.3.1 and later; before that only the first profile of a home got the keys). A profile that
  already sends OTEL to a collector of your own is left alone, with a warning. `uninstall` removes
  the keys only from the profile it runs with.
- **Not supported yet:** pointing one `CLAUDE_CONFIG_DIR` at the same folder from two different
  home folders, or pinning one port for the repository (`--otel-port`) while you use two home
  folders. Both homes then claim the same port. The second one cannot start its receiver, and its
  session shows the "receiver-down" (port-conflict) reason. The same can happen by chance: the
  first home's receiver stopped while idle, and the second home picked that same free port. The
  `hook.log` warning says how to move the home folder to a new port
  ([details](otel-tab.md#the-local-otel-receiver-was-not-reachable)). One receiver per OS user
  instead of per home folder is planned.

## Only your own hooks can talk to it

The receiver is on loopback, but other programs and other OS users on the same machine could still
reach the port. So every control request is signed with a secret that only your OS user can read
(`~/.artisyn/otel/token`):

```text diagram=otel-handshake
 Hook (repo session)                               Shared receiver
   │ POST /artisyn/hello {clientNonce, ownerHash} ──►│
   │◄── 409 owner-mismatch (another OS user's one)   │
   │◄── 200 {serverNonce, proof, capabilities}       │   proof = HMAC(token, clientNonce, serverNonce)
   │ verify the proof before sending anything        │
   │ POST /artisyn/register + x-artisyn-auth ───────►│   HMAC over nonce, path and body
   │◄── 200 {ok, receiverVersion, capabilities}      │   a bad signature: 401, logged as auth-reject
```

The hook checks the receiver's proof before it registers anything, so a stranger's program that took
the port never learns where your repositories are or which server they upload to. Server nonces are
single-use and expire after 30 seconds.

## How each record finds its repository

```text diagram=otel-routing
 OTLP record ─► session.id ─► session registered? ── yes ─► signal enabled for that repo?
                                    │                          ├─ yes ─► that repo's OTEL folder
                                    no                         └─ no ──► dropped (counted)
                                    ▼
                    resource tag artisyn.repo matches an installed repo? ── yes ─► that repo's folder
                                    │
                                    no ─► pending spool (5 min, 5000 records) ─► delivered when the
                                                                                session registers,
                                                                                else dropped
```

- A session registers when it starts, so its records go straight to its repository.
- Records that arrive a moment before the registration wait in a short pending spool.
- The installer also adds a resource tag, `artisyn.repo=<key>`, to the repository's local settings.
  The key is a short hash of the repository path, so no local path ever leaves your machine in the
  OTEL stream.
- A repository with traces switched off (`otelTraces: false`) gets logs and metrics only.

## Which settings Claude Code actually uses

```text diagram=otel-settings
 Managed settings (file · OS policy · admin console) ── always win ──┐
 ~/.claude/settings.json (written by the installer) ─────────────────┼─► effective OTEL config
 .claude/settings.local.json mirror (Claude Code < 2.1.282 only) ─ ─ ┘          │
                                                                                ▼
                                             endpoint is the Log Hub receiver? ── yes ─► OTEL tabs filled
                                                     │
                                  no, an admin pinned it ─► "managed-endpoint" / "managed-disabled"
                                  no, your own collector kept ─► "not-configured"
```

- Since Claude Code 2.1.282, telemetry settings in a project's `.claude/settings.json` or
  `.claude/settings.local.json` are ignored ([details](otel-tab.md#claude-code-21282-change)). That
  is why the installer writes them to your user settings, and keeps a copy in the project's local
  settings only for older Claude Code versions.
- Settings your organization manages always win. Log Hub never tries to override them; it tells you
  why the tabs are empty instead ([Admin-managed OTEL](otel-tab.md#admin-managed-otel), and
  [OTEL for organization admins](otel-admin-guide.md) for the admin side).

## Your own collector: proxy, keep or replace

When your user settings already export OTEL somewhere else, the installer asks once (or takes
`--otel-existing=proxy|keep|replace`):

| Choice | What happens | Log Hub OTEL tabs |
|---|---|---|
| `proxy` | Claude Code exports to the receiver, which forwards every request unchanged (OTLP/HTTP JSON, headers included) to your collector. A small user-level hook keeps the receiver running for every project. | filled |
| `keep` | Your settings stay as they are. | empty, reason "OTEL is not configured" |
| `replace` | Claude Code exports only to the receiver. | filled |

Your original keys are saved to `~/.artisyn/otel/forward.json` and put back exactly when the last
repository is uninstalled. Header values (your collector's credentials) are never written to any
Log Hub log.

## When OTEL does not arrive

At the end of each turn the hook asks the receiver how many records it got for that session and
adds one small `otel-status` event to the upload:

```text diagram=otel-status-flow
 Hook at Stop / SessionEnd ── session-status ──► receiver: logs · metrics · traces received
          │                                                │
          └── why: managed settings, effective config,     ▼
              Claude Code version ────────────► otel-status event: ok · partial · none + reason
                                                           │ normal upload
                                                           ▼
                                   Log Hub: session reason panel / partial banner,
                                   repo and team coverage banner, reason chips, "Sessions with OTEL"
```

The session tab names the reason and how to fix it, and the repository and team tabs show "OTEL for N of M sessions", so totals are never read as zeros for the
sessions that sent nothing. Every reason is explained in
[Troubleshooting: OTEL tab is empty](otel-tab.md#troubleshooting-otel-tab-is-empty).

## Background log uploads

Since hook 3.0.0 the same receiver is also the **single uploader of your session logs** (the
transcripts and the hook's own records, not only OTEL). At the end of a turn and at the end of a
session the hook does not upload by itself any more: it writes a small job file and returns at once,
so Claude Code no longer waits for "Uploading logs…".

```text diagram=upload-queue-components
 Developer machine (one OS user)

  repo A hook ─┐  end of turn / session end
  repo B hook ─┼── 1. uploader up? (heartbeat.json, refreshed every 5 s)
  repo C hook ─┘   2. yes: write a job ──► ~/.artisyn/upload/queue/
        │                                               │ picked up within a second
        │                                               ▼
        │                         Shared receiver (one process per OS user)
        │                          ├─ uploader ─► runs the job with THAT repo's own hook copy
        │                          └─ OTEL listener 127.0.0.1:<port>
        │                                               │
        │ 3. no uploader: upload itself, as before      ▼
        └────────────────────────────────► one upload per repository at a time
                                                        │
                                                        ▼ that repo's server URL and API key
                                                 Log Hub server
```

- **When data leaves the machine:** a moment after the turn or session ends, when the receiver
  picks up the job. The job file holds paths and the session id, never the API key; the upload
  reads the key from the repository's own config, like every hook run.
- **Fallback:** when no uploader is running (first session after an install, or an older receiver
  still holding the port), the hook uploads in process exactly as before and starts a new receiver
  for next time. If an older receiver still has the OTEL port, the new one only runs uploads
  ("queue-only") until the older one exits. Older hooks in other repositories keep uploading
  themselves; one upload per repository at a time is guaranteed either way.
- **No connection:** an upload stops after a 3 s connect timeout and is retried later with backoff
  (30 s up to 15 min, 10 tries within 24 hours). Nothing is deleted from your machine.
- **Given up:** a job the server rejects, or that runs out of tries, moves to
  `~/.artisyn/upload/failed/`. The repository's Installed Hooks panel shows an "upload jobs failed"
  recommendation. The data is not lost — the next successful upload of that repository sends it and
  empties the folder.

### When uploads seem stuck

- `~/.artisyn/upload/heartbeat.json` with a time from the last few seconds means the uploader is
  running. No file, or an old one, means it is not — the next end of turn uploads in process and
  starts it again.
- Jobs that stay in `~/.artisyn/upload/queue/` show their `attempts` and `lastError`.
- The repository's `.artisyn/ai_work_dir/hook.log` says what each run did: `queued` (handed to the
  uploader), `run-job …` (the background upload), `job failed …`, or
  `aborted: server unreachable`. `~/.artisyn/otel/receiver.log` has the receiver's side (`job-start`,
  `job-done`, `job-retry`, `job-failed`, `queue-only`).
- Run `/status` in Claude Code (2.1.327 and later) to see whether the plugin's hooks load at all: it
  lists broken agent, skill and command files and hook matchers that never match.

## Where things live on your machine

| Path | What it is |
|---|---|
| `~/.artisyn/otel/port.json` | the receiver's port, chosen once per OS user (`--otel-port <n>` changes it) |
| `~/.artisyn/otel/token` | the shared secret of the handshake, readable only by you |
| `~/.artisyn/otel/repos.json` | the repositories this user installed the hook in |
| `~/.artisyn/otel/registry.json` | registered sessions, kept across receiver restarts for 24 hours. Since hook 4.1 it holds no API key, only the path of each repository's `.artisyn/config/log-hub.local.json`, from which the receiver reads the key |
| `~/.artisyn/otel/forward.json` | your own collector's settings, for proxy mode and the uninstall restore |
| `~/.artisyn/otel/receiver-replace.json` | when a session last replaced an older receiver, and how often that failed (hook 4.1) |
| `~/.artisyn/otel/receiver.log` | the receiver's log (each line is also mirrored into the repository's own log) |
| `~/.artisyn/otel/bin/` | a copy of the receiver used by the proxy-mode user hook |
| `~/.artisyn/upload/queue/` | upload jobs waiting for the background uploader (hook 3.0.0) |
| `~/.artisyn/upload/failed/` | upload jobs that gave up; their data is sent by the next successful upload |
| `~/.artisyn/upload/heartbeat.json` | refreshed every 5 s while the uploader runs |
| `~/.artisyn/node-check.json` | when the "update Node.js" warning was last shown (at most once a day) |

`--restart-otel-receiver` stops the receiver; the next Claude Code session starts it again with the
installed code.
