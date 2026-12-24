# Deployment architecture & data flow

How a typical self-hosted Log Hub install looks, which data it collects, where that data goes and
who can read it. Written for security and infrastructure reviewers; every picture has a numbered
legend or a table with the same facts in text.

## Key facts for a risk review

- **Self-hosted, your perimeter.** The Log Hub server (one app container and one PostgreSQL
  container) runs on a host you operate. Session data goes from developer machines to that server
  only. Nothing is sent to the Log Hub vendor: no session data, no telemetry, no usage reports.
- **It collects much more than token counts.** The hook uploads complete Claude Code transcripts as
  they are, without redaction: prompts, model replies, tool inputs and results — so the content of
  any file Claude read and the output of any command it ran. Treat the server as holding source
  code and anything else developers put into a session.
- **Log Hub is not in the model path.** Claude Code talks to its model provider directly. Log Hub
  only copies, in the background, what Claude Code already wrote to disk. The one exception is the
  opt-in post-turn analysis, which runs the developer's own `claude -p` (see the diagrams below).
- **Few, switchable outbound calls.** Besides the configured sign-in provider and SMTP relay, the
  server makes a handful of anonymous reads of public pages (versions, prices, releases, public
  repository check). Each can be turned off; with them off Log Hub runs fully air-gapped.
- **Access in the app is per owner and per team.** The admin role grants no access to session data
  in the app. Whoever operates the server, its database and its backups can read everything.

The diagrams:

1. [Deployment topology](#deployment-topology)
2. [Network connections: every port and every outbound call](#network-connections-every-port-and-every-outbound-call)
3. [On the developer machine: what the hook reads and where it goes](#on-the-developer-machine-what-the-hook-reads-and-where-it-goes)
4. [One Claude Code session over time](#one-claude-code-session-over-time)
5. [Inside the server: from upload to screen](#inside-the-server-from-upload-to-screen)
6. [Data inventory: what is stored, where, how long and who can see it](#data-inventory-what-is-stored-where-how-long-and-who-can-see-it)
7. [Who can see what](#who-can-see-what)

## Deployment topology

A typical self-hosted install: each developer machine runs Claude Code with the Log Hub hook
plugin, and one server host inside your network runs Log Hub with Docker Compose (an app
container and a PostgreSQL container). Claude Code keeps talking to its model provider directly;
Log Hub is not a proxy in that path. Session data goes only to your own Log Hub server, and the
Log Hub vendor receives none of it.

![Deployment topology: developer workstations with Claude Code, the Log Hub hook plugin and a loopback-only OTEL receiver upload over HTTPS through a reverse proxy to the self-hosted Log Hub app and PostgreSQL containers; Claude Code talks to its model provider directly](images/arch-deployment.svg)

1. **Claude Code → model provider.** Prompts, file contents and tool results, over HTTPS with the
   developer's own Claude credentials (Anthropic API, or Bedrock / Vertex AI if Claude Code is set
   up for them). Log Hub neither sees nor changes this traffic.
2. **Claude Code → hook (local).** Claude Code runs the hook scripts on its lifecycle events; the
   hook also reads the session transcripts from disk and keeps its queue in `.artisyn/ai_work_dir/`.
3. **Claude Code → OTEL receiver (local).** Claude Code's own OpenTelemetry export, OTLP/HTTP JSON
   to `127.0.0.1` only. The receiver writes it to disk for the hook to upload.
4. **Hook → Log Hub server.** The main data flow: full transcripts (prompts, tool inputs and
   results, file contents Claude read, command output), hook events, project context and OTEL
   records — see [What is collected](data-collection.md#what-is-collected). HTTPS through your
   reverse proxy, `x-api-key` header with the developer's personal key. The hook also downloads
   its installer from the same server (`/static/`).
5. **OTEL receiver → Log Hub server.** Realtime OTEL records while a session runs
   (`/api/v2/otel-realtime`, best effort, same API key); the regular upload stays the durable copy.
6. **Browser → Log Hub server.** Users read sessions and reports in the web client served from
   the same origin, with an `httpOnly` session cookie ([Authentication modes](authentication-modes.md)).
7. **App → PostgreSQL.** All application data, over the internal Docker network; port 5432 is not
   published on the host.
8. **App → host volumes.** The upload queue, export/import staging and server logs live in bind
   mounts under `$LOG_HUB_DATA_DIR`, next to the database files (`pgdata/`).
9. **App → public metadata lookups.** On by default, no session data: the npm registry (latest
   Claude Code version), Anthropic's pricing page, the Log Hub release check, and for repositories
   hosted on github.com / gitlab.com / bitbucket.org a "is this repository public?" check that
   sends the repository path. Each can be turned off — see
   [Outbound connections](security-hardening.md#44-outbound-connections-from-the-server).
10. **App ↔ identity provider (optional).** Only with Entra ID or Cognito sign-in: OAuth 2.0 /
    OIDC; the browser is also redirected to the provider to sign in.
11. **App → SMTP relay (optional).** Sign-up, password and budget emails through your mail server.
12. **Post-turn analysis (opt-in per repository).** When a repository enables it, the hook runs a
    local `claude -p` with the developer's account, so aggregate figures and a sample of prompt
    texts go to the model provider; only the result is uploaded to Log Hub — see
    [Post-turn analysis](data-collection.md#post-turn-analysis).

The shipped `docker-compose.yml` publishes the app on `127.0.0.1:5003` only, so other machines
reach it through a reverse proxy on the server host that terminates TLS. Plain `http://` is
accepted but not recommended ([Trust model](trust-model.md)).

## Network connections: every port and every outbound call

Clients reach Log Hub through one port, HTTPS 443 on your own reverse proxy; the database is never exposed. Log Hub sends no session data, telemetry or usage reports to its vendor. The server's few outbound calls to the internet are anonymous reads of public pages and APIs (row 10 reads the vendor's public release list, row 11 names the repository it asks about); each can be switched off, and with them off Log Hub works fully air-gapped.

![Network diagram: developer machine, server host and outbound destinations, with every port and every outbound call numbered](images/arch-network.svg)

| # | From → To | Port / protocol | What is sent | Default | How to turn off |
|---|---|---|---|---|---|
| 1 | Claude Code → local OTEL receiver | `127.0.0.1:25317`, OTLP over HTTP, loopback only | Claude Code's OpenTelemetry metrics and events | On while the hook is installed | Uninstall the hook |
| 2 | Hook and OTEL receiver → your TLS proxy → Log Hub | HTTPS 443, only to the configured `serverUrl` | Session transcripts, hook events, OpenTelemetry data, the user's API key; the hook installer is also downloaded from here | On (this is the product) | Uninstall the hook or revoke the API key |
| 3 | Web browser → your TLS proxy → Log Hub | HTTPS 443 | Web UI and API calls with the session cookie; the page loads nothing from the internet | On | — |
| 4 | TLS proxy → Log Hub app | HTTP 3000 (Docker publishes it on `127.0.0.1:5003` only) | The same traffic, TLS removed | On | Never expose this port past the proxy |
| 5 | Log Hub app → PostgreSQL | TCP 5432 on the internal Docker network | All stored data | On | Never publish this port |
| 6 | Log Hub → your SMTP relay | SMTP 587 / 465 | Sign-up, password-reset and budget e-mails | Only when `SMTP_HOST` is set (required by the `password-confirm` and `strict-managed` modes) | Leave `SMTP_HOST` empty in a mode that does not need it |
| 7 | Log Hub → Azure Entra ID or AWS Cognito | HTTPS 443 | Sign-in code exchange and key / discovery reads; the browser is redirected there too | Only in `azure-oauth` / `cognito-oauth` | Use another `AUTH_MODE` |
| 8 | Log Hub → `registry.npmjs.org` | HTTPS 443, anonymous GET | Nothing; reads the latest Claude Code version numbers | On, hourly | `AI_TOOL_VERSION_CHECK_ENABLED=false` |
| 9 | Log Hub → `platform.claude.com` | HTTPS 443, anonymous GET | Nothing; reads the public model pricing page | On, at most once a day | `MODEL_PRICING_FETCH_ENABLED=false` (an admin's **Fetch now** click still fetches) |
| 10 | Log Hub → `api.github.com` | HTTPS 443, anonymous GET | The Log Hub version in the `User-Agent`; reads the latest Log Hub release | On for official release images, at most once a day | `LOG_HUB_RELEASE_CHECK_ENABLED=false` |
| 11 | Log Hub → GitHub / GitLab / Bitbucket API | HTTPS 443, anonymous GET | The repository's owner and name in the URL, only for repositories hosted there; no credentials | On, background, each repository at most once a day | `SECRET_REPO_VISIBILITY_CHECK=off` (see [Secret audit](secret-audit.md)) |
| 12 | Log Hub → `openrouter.ai` | HTTPS 443, anonymous GET | Nothing; reads the public model price catalog | Only when an admin clicks **Import from OpenRouter** | Do not click it |
| 13 | Hook → the developer's own Claude Code (`claude -p`) | Local process; Claude Code then calls its usual AI provider | A turn summary and a sample of prompts (up to 60 KB) for the cost advisor and session attributes | Off; a team or user opts in | Leave the advisor and attributes off |
| × | Log Hub → its vendor | — | Nothing, ever | — | — |

If a larger platform manages Log Hub through the [M2M API](m2m-api.md), its server is one more client
of the same port as rows 2 and 3, with the M2M token in a header. The API is off by default, and Log
Hub never calls the platform.

For an air-gapped install set the variables in rows 8–11 to off, use a sign-in mode without an external identity provider, and keep model prices up to date by hand. Every variable is described in [Server configuration](server-configuration.md); proxy and firewall advice is in [Security hardening](security-hardening.md).

## On the developer machine: what the hook reads and where it goes

The hook is a set of plain Node.js scripts that Claude Code runs as a plugin, plus one background
receiver per OS user. Everything is staged on local disk first and sent only to the Log Hub server
in the repository's config, over HTTPS with that developer's API key. The full list of collected
fields is in [What is collected](data-collection.md#what-is-collected).

![Developer machine: Claude Code writes transcripts, fires hook events and exports OTLP to a loopback receiver; the hook stages data under .artisyn/ and ~/.artisyn/upload/, and an uploader sends it over HTTPS with the API key to the Log Hub server; personal file content is never sent](images/arch-developer-machine.svg)

1. **Claude Code → transcripts** (local disk). Claude Code itself writes every session to
   `~/.claude/projects/<project>/` as JSONL: prompts, model replies, tool inputs and outputs, so
   the text of every file Claude read and every command output it saw.
2. **Claude Code → hook** (local process, JSON on stdin). Events: `SessionStart`, `SessionEnd`,
   `UserPromptSubmit`, `Stop`, `StopFailure`, `PostToolUse`, `PostToolUseFailure`, `PostToolBatch`,
   `PermissionRequest`, `PermissionDenied`, `SubagentStart`, `SubagentStop`, `PreCompact`,
   `PostCompact`, and `PreToolUse` for PowerShell only. The hook records prompt text, tool name and
   input, timings and git branch; it never blocks or decides a tool call.
3. **Claude Code → shared receiver** (OTLP/HTTP JSON to `127.0.0.1` only, no network exposure).
   Logs and metrics (traces if chosen at install), including tool names and parameters.
4. **Transcripts → hook / uploader** (local read). Transcripts of the project, including sub-agents
   and older sessions still on disk, are read and uploaded **as is, not redacted**.
5. **Repository and local files → hook** (local read, at most once per change). Git remote URL
   without credentials, branch, `user.name`, counts of tracked files and lines, and the
   [environment snapshot](data-collection.md#environment-snapshot): the text of tracked project
   rules, skills and agents; for `CLAUDE.md`, personal (`~/.claude/`, `*.local.*`) and untracked
   files only name, path, size, hash and git status.
6. **Hook → `.artisyn/` in the repository** (local write). Hook events, OTEL chunks, upload
   manifests and `hook.log`. The API key and server URL sit in `.artisyn/config/log-hub.local.json`,
   which is gitignored.
7. **Hook → upload queue** (local write). At `Stop` and `SessionEnd` the hook drops a job file in
   `~/.artisyn/upload/queue/` and returns. The job holds no API key.
8. **Queue → uploader** (local process). The receiver runs each job as that repository's own hook
   script. If no receiver runs, the hook uploads itself; `UserPromptSubmit` also uploads the current
   session in the background at most once a minute.
9. **Uploader → Log Hub server** (HTTPS POST `/api/v2/logs` and `/api/v2/logs/append`, `X-API-Key`
   header). Items 4 to 6, plus the full output of CLI tools listed under Monitored Tools in Log Hub.
   Gzip, chunks under 1 MB that resume after a break, only new lines when possible.
   Failed uploads stay on disk and retry ([Background log uploads](otel-architecture.md#background-log-uploads)).
10. **Receiver → Log Hub server** (HTTPS POST `/api/v2/otel-realtime`, `X-API-Key`). On by default:
   OTEL logs and spans while the session runs. For this the receiver reads the API key from the
   repository's `.artisyn/config/log-hub.local.json` and keeps it in memory only. Since hook 4.1
   `~/.artisyn/otel/registry.json` in the user profile holds only the path of that file
   (`keyPath`), never the key; an entry an older receiver wrote with a key is rewritten without it.
   A session of an older hook still sends its key to the receiver, which keeps it in memory only.
11. **Hook → `claude -p`** (optional, off until enabled per repository). The hook asks the server
   whether [post-turn analysis](data-collection.md#post-turn-analysis) is on, then runs a local
   `claude -p` with turn aggregates and a size-capped sample of prompt texts.
12. **`claude -p` → Anthropic API** (optional). Runs with the developer's own Claude Code account,
   like any other Claude Code call.
13. **`claude -p` result → Log Hub server** (optional, HTTPS, `X-API-Key`). Only the advisor text or
   attribute values and the cost of the evaluation, not the transcript.

The red box is what the hook itself never sends. Anything Claude puts into a session is a different
matter: it is in the transcript and reaches the server. See also the [Trust model](trust-model.md).

## One Claude Code session over time

This is what happens, and what crosses the network, during one Claude Code session on a developer
machine with the Log Hub hook installed. Claude Code talks to its model vendor on its own; Log Hub
is never in that path. The hook and the local receiver only copy what Claude Code already wrote to
disk to your Log Hub server, in the background.

![Sequence diagram of one Claude Code session: install notices, session start, each turn with direct model traffic and background uploads to the Log Hub server, optional post-turn analysis, session end and later reading in the browser](images/arch-session-sequence.svg)

1. **Once:** the developer signs in to Log Hub, accepts its data-collection notice and creates an API key.
2. **Once:** the hook installer prints a data-collection notice naming the server and what is sent.
3. Claude Code fires `SessionStart`; the hook writes a local event.
4. The hook starts (or registers with) the local receiver, one per OS user, listening on 127.0.0.1 only.
5. The hook fetches the CLI tool-monitoring config from the server (short timeout; a cached copy is used if the server does not answer).
6. The developer types a prompt.
7. Claude Code fires `UserPromptSubmit`; the hook records the prompt locally.
8. A detached background process uploads the current session's files, at most once a minute.
9. Claude Code exchanges requests and responses with Anthropic (or Bedrock / Vertex) directly. Log Hub does not proxy, see or delay this traffic.
10. Claude Code exports OpenTelemetry records to the loopback receiver, which writes them to local files.
11. The receiver forwards OTEL logs and spans live to `/api/v2/otel-realtime` (on by default, at most every 5 s; `otelRealtime: false` turns it off). The server writes them straight to PostgreSQL.
12. The turn ends: Claude Code fires `Stop`.
13. The hook writes an upload job to a queue in the user's home folder and returns in about 0.2 s. The job holds no API key.
14. The receiver runs the job: `POST /api/v2/logs` (or `/api/v2/logs/append` for a grown transcript), gzip-compressed, with the API key header. The server stores the raw body on disk and answers `201` at once.
15. A background worker on the server parses the staged body and writes the session into PostgreSQL.
16. Optional, off by default: if the server says post-turn analysis is enabled for the repository, the hook runs a local `claude -p` with the developer's own Claude account.
17. Only the analysis result is sent to the server, not the transcript again.
18. The session ends: Claude Code fires `SessionEnd`.
19. The hook queues a `session-end` job, or flushes the session itself when no receiver is running.
20. The final upload uses the same route as step 14.
21. Later, the developer (or a teammate with access) opens Log Hub in a browser; the server reads PostgreSQL.

**When the server is unreachable**, nothing on the developer side fails: the hook never blocks a
prompt or a tool call, an upload gives up after a 3 s connect timeout, and the job is retried later
(30 s, then up to every 15 minutes). Files stay on disk until an upload succeeds. Details:
[Data collection](data-collection.md#when-uploads-happen) and
[OTEL collection architecture](otel-architecture.md#background-log-uploads).

## Inside the server: from upload to screen

One upload, from the hook to a browser. Uploads are staged on disk and ingested by background
workers into PostgreSQL, the only source of truth; everything else on disk is a short-lived
staging copy, a disposable cache or the server's own logs. Every read passes access checks first.

![Data flow inside the Log Hub server: hook uploads pass API-key ingest routes, are staged on disk, ingested by queue workers into PostgreSQL, enriched by background jobs, and read through access-checked APIs by the web app; part cache, export/import zips and server logs are the only other data on disk](images/arch-server-flow.svg)

1. **Hook → ingest routes.** The hook calls `POST /api/v2/logs`, `POST /api/v2/logs/append` and
   `POST /api/v2/otel-realtime` with its `x-api-key`. The key is checked before the body is read
   (bad key: `401`, repeated failures from one source: `429`). Bodies are capped: log uploads at
   `LOGS_MAX_BODY_MB` after decompression (default 2,500 MB, gzip ratio ≤ 100), realtime batches at 1 MiB.
2. **Ingest routes → upload staging.** Transcript, sub-agent, OTEL-chunk and append uploads are
   written as files under `upload-queue/u<userId>/` and answered with `201` at once. Large uploads
   arrive in chunks and are reassembled there.
3. **Realtime OTEL → database.** Realtime OTEL batches skip the queue and are written straight into
   the OTEL tables; the regular OTEL chunk upload stays the durable copy.
4. **Staging → ingest workers.** Every server worker process claims the oldest queued upload
   (row lock with a lease), so a crashed worker's upload is picked up again; transient errors are
   retried, a broken file is marked failed and reported back to the hook.
5. **Workers → database.** The worker stores the log in blocks of about 4 MB, extracts session
   statistics in the same transaction and deletes the staged file. A transcript that this server cannot
   process (for example, one line over `LOGS_MAX_LINE_MB`) keeps its file, so an admin can retry it.
6. **Database ↔ background jobs.** Jobs read stored data and write derived rows: OTEL projection,
   statistics re-extraction and tool usage, the secret scan (stores masks, never values),
   budget threshold checks (can e-mail notices through your SMTP relay), retention purge (default
   30 days, also clears the part cache) and clean-up of stale chunks and finished jobs.
7. **Database ↔ read API.** The web app's `/api/v1` routes need a session cookie. You see your own
   repositories and sessions; a team view shows only current members' data, filtered by the team's
   access mode; the raw conversation is owner-only, with narrow team exceptions (owner, managers
   and ADLC trainers of a restricted team). The admin
   role grants no access to session data, and "not yours" answers the same `404` as "does not exist".
8. **Read API ↔ part cache.** Session-log parts already viewed are kept as gzip files under
   `upload-queue/part-cache/` (default cap 1 GB, dropped after 14 days unread). The cache can be
   deleted at any time; it refills from the database.
9. **Read API ↔ export / import.** A repository owner or a team owner or manager can export sessions as a zip
   built from the database, or import one; zips are staged under `export-import/` and deleted after
   the job TTL. Secret findings are not exported.
10. **Read API ↔ web app.** The React app is served by the same server (same origin, `httpOnly`
    cookie) and loads no third-party assets.
11. **Server logs → admin API.** Operational logs (`logs/app-*.log`; `logs/sql-*.log` holds SQL
    text without parameter values; 5 / 3 days, 100 MB cap) feed the admin Error Logs tab and the
    logs archive download. Two disclosed exceptions to "admins see no session data": an admin can
    download the raw file of a queued or failed upload, and server logs may contain fragments of
    session data (see the [Data Collection Notice](data-collection-notice.md)).

Storage paths and volumes: [Component reference](component-reference.md); limits and retention
settings: [Server configuration](server-configuration.md).

## Data inventory: what is stored, where, how long and who can see it

Log Hub stores much more than token counts. The hook uploads complete Claude Code transcripts as
they are, without redaction: every prompt, model reply, tool input and tool result, which includes
the content of any file Claude read and the output of any command it ran. The table lists every
kind of data, where it lives, which setting controls how long it is kept, and who can read it.
Retention settings are server environment variables (see [Server configuration](server-configuration.md));
every purge is a hard delete. Log Hub does not encrypt data at rest itself, so use disk or volume
encryption if your policy requires it ([Security hardening](security-hardening.md)).

![Data inventory matrix: ten data categories with sensitivity, storage location, retention setting and who can see each one](images/arch-data-inventory.svg)

| Data | Sensitivity | Where it is stored | How long it is kept (setting, default) | Who can see it |
|---|---|---|---|---|
| Session transcripts: prompts, replies, tool calls and results, files Claude read, command output, sub-agents | High | Developer machine (Claude Code's own `~/.claude/projects`); PostgreSQL, as uploaded; browser memory while viewed | `SESSION_RETENTION_DAYS` (30), counted from the session's first upload; earlier if the user deletes the session or the account | Owner; team by access mode and role; not the admin role; server operator |
| OTEL event records: tool names and tool parameters (commands, paths) | High | Developer machine (`.artisyn/ai_work_dir/telemetry/otel/`); PostgreSQL | Server: same 30-day purge. Developer machine: deleted after upload, else `otelRetentionDays` in the hook config (7) | Owner; team by access mode and role; operator |
| Usage and cost metrics: tokens, cost, model, timings, tool and file counts | Low | PostgreSQL | Purged with their session | Owner; team by access mode and role; admin sees totals only; operator |
| Git and project context: remote URL (credentials removed), branch, git `user.name`, absolute paths, project `CLAUDE.md`, rules, skills, MCP config (credentials removed), `hook.log` tail | Medium | PostgreSQL; `hook.log` on the developer machine | Purged with their session; a repository entry stays until its owner or an admin removes it | Owner; team by access mode and role; admin sees repository URLs; operator |
| Personal (user / local) config files: name, relative path, size, dates, hash, git status — never the content (hook 3.5+) | Low | PostgreSQL (environment snapshot) | Deleted when no session references the snapshot | Owner; team sees names only; operator |
| Secret-audit findings: rule, mask, HMAC fingerprint, safe context — never the value | Medium | PostgreSQL; not included in exports | Rebuilt on every re-scan; removed with the session | Owner; team aggregates; operator |
| Account data: email, display name, role; password, API keys and access tokens only as hashes | Medium | PostgreSQL; httpOnly session cookie in the browser; API key in the gitignored `log-hub.local.json` | Until the account is deleted by the user or an admin; a web login expires after 1 h idle | The user; team members see each other's emails; admin sees the user list; operator |
| Server operational logs: errors, SQL text (no bound values), emails, user ids, client IPs | Medium | Server disk, `$LOG_HUB_DATA_DIR/logs` | `LOG_RETENTION_DAYS` (5), `SQL_LOG_RETENTION_DAYS` (3), `LOG_RETENTION_MAX_MB` (100); today's files are always kept | Admin (Error Logs tab, log archive download); operator |
| Staging and cache files: raw uploads waiting for ingest, gzip copies of transcript parts | High | Server disk (`upload-queue/`, `upload-queue/part-cache/`); upload jobs without the API key in `~/.artisyn/upload/` on the developer machine | Staged: until ingested, partial uploads 24 h, failed ones until an admin clears them. Cache: `SESSION_PART_CACHE_TTL_DAYS` (14), `SESSION_PART_CACHE_MAX_MB` (1024) | Admin can download the staged file of a failed upload; operator |
| Session exports (ZIP): full transcripts and session data | High | Server disk (`export-import/`) while the job runs; then the exporter's own machine | Server: `EXPORT_IMPORT_JOB_TTL_MS` (30 min). The downloaded ZIP is outside Log Hub's control | Repository owner, or the team owner or a manager for the team's members; operator while staged |

With the [M2M API](m2m-api.md) turned on, PostgreSQL also holds its log: the calls with their time,
caller address, action and target, which can be an email address, a team name or a repository URL. It
is kept for `M2M_LOG_RETENTION_DAYS` (365) and visible to admins and the operator.

"Team" means only members who accepted the disclosure notice: a transparent team shows every
member everything, a restricted team only the team owner, managers and ADLC trainers (see
[Team roles and access modes](team-roles.md)). The admin role grants no session data in the app. Whoever operates the server, its
PostgreSQL and its backups can read everything at database and disk level, and backups follow the
operator's own retention. More: [What is collected](data-collection.md#what-is-collected) and the
[Trust model](trust-model.md).

## Who can see what

Every request passes one of two gates. The hook sends a per-user API key, and a person in the
browser sends a server-side session cookie that they got when they signed in. How they sign in
depends on the server's `AUTH_MODE` ([Authentication modes](authentication-modes.md)). After the
gate, the access rules are the same in every mode: a caller sees their own repositories. In a
team, a caller sees only rows of current members, and the team's access mode and the caller's
role decide what they see. In a `restricted` team, a member is visible only after they accept the
disclosure notice. Anything that is not yours gets the
same `404` as an id that does not exist. These rules apply only inside the app. Anyone with direct
access to the database or the server's disk can read everything
([Trust model](trust-model.md)).

![Access control in Log Hub: the hook's API key and the browser's session cookie pass separate checks before the personal, team and admin rules, which read PostgreSQL. Anonymous and not-yours requests get 401 or 404. A server operator reaches the database and disk directly, outside the app. A side panel lists the six AUTH_MODE values and which of them suit production.](images/arch-access.svg)

| Actor | Authenticates with | Can see | Cannot see |
|---|---|---|---|
| Developer's hook | Per-user API key (`X-API-Key`) | Uploads into the key owner's own sessions | Any other user's session (`404`) |
| Developer in the browser | Session cookie from sign-in | Their own repositories and sessions, including raw transcripts | Other users' repositories (`404`) |
| Team member, owner, manager or trainer | Session cookie and team membership | Sessions of current members who accepted the disclosure notice, as the access mode and role allow. In a `restricted` team a plain member sees only their own sessions, a manager sees no prompt text, and a trainer sees no analytics. In a `transparent` team every member sees everything | Members who left the team, repositories that are not linked to the team, and in a `restricted` team, members who have not accepted the notice |
| Admin role | Session cookie and the `admin` role | Users, settings, pricing, retention, and aggregate counts, tokens and cost. For debugging: staged upload files and server logs | Session data in the app, unless the admin owns the repository or has a team role that grants it |
| A user's script or agent, when [access tokens](access-tokens.md) are on | Personal access token (`Authorization: Bearer`) | What its owner can see in the app, raw transcripts included; read-only | Admin pages and routes, API keys and tokens; it can change nothing |
| A platform's server, when the [M2M API](m2m-api.md) is on | M2M token (`X-LogHub-M2M-Token`) | Users, teams, members, repositories, API-key names and settings of the whole installation, and it can change them | Sessions, prompts, logs, analytics and spend; password links |
| Anonymous caller | Nothing | Nothing | Everything (`401`), and "not yours" looks like "does not exist" (`404`) |
| Server operator / DBA | Host, database or disk access | Everything that is stored, directly | Nothing. This access is outside the app, so control it with host, database and backup permissions |

In `AUTH_MODE=none` anyone who can reach the port locally can sign in as any user, the admin
included. Use it only on a single-user machine where the port listens on `127.0.0.1`
([Security hardening](security-hardening.md)).
