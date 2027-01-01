---
type: "Architecture Guide"
title: "Hook API Versioning (v2 logs upload, v1 removed)"
description: "Why log upload moved from POST /api/v1/logs to POST /api/v2/logs, the removal of v1 (old hooks get 404 and must upgrade), the hook-version compatibility matrix, and the hook-to-OTEL-receiver cross-version contract (legacy per-project and shared per-user modes, hello/auth, register contract 1, capabilities, session-status, the otel-status event)."
tags:
  - hooks
  - api
  - otel
generated: { by: "claude-code", at: "2026-12-24T17:00:00+04:00" }
---

# Hook API Versioning (v2 logs upload, v1 removed)

> **Current state (open-source readiness, 2026-10-14):** `POST /api/v2/logs` is the only log upload
> route. The synchronous `POST /api/v1/logs` was removed — `LogsController.postLogs`, its private
> `stripNullChars` copy and the `api/v1/logs` entry of `LOG_INGEST_ROUTES`
> (`server/src/common/body-limits.ts`). The route now answers Nest's default `404`, so a hook older
> than `1.7.0` stops uploading and must be upgraded. `LogsController` keeps only
> `POST /api/v1/log-echo`, which the hooks installer calls to check an API key. The sections below
> keep the history of the v1/v2 split for context.

The v2 route exists because of the async upload-processing queue: the server stages an uploaded log body to
disk and parses/upserts it later, off the request path, instead of doing so synchronously inside
the HTTP request. This changes the API contract for a broken upload (a malformed NDJSON body no
longer 400s immediately — it becomes a `failed` queue row surfaced on a *later* call instead), so
the new behavior lives on a brand-new route rather than being folded into the existing one. This
article documents why, and exactly which hook versions see which behavior.

---

## Why a new route instead of changing the existing one in place

An old, already-installed hook (`send-logs-hook.js` < `1.7.0`) has `POST /api/v1/logs` hardcoded
and never reads the response body on a `201` (`uploadFile()`'s success branch just does
`res.resume()`). If the async behavior had been grafted onto `/api/v1/logs` directly, an
un-upgraded hook would see a fast `201` for a file that actually failed to parse — a silent
regression (zero error signal), not just a missed feature.

Instead:

- **`POST /api/v1/logs`** (`LogsController`) was **frozen** — not modified by the queue work, keeping its
  synchronous parse-then-upsert behavior and empty `201` body for un-upgraded hooks. It has since
  been **removed** (see the note at the top) and returns `404`.
- **`POST /api/v2/logs`** (`server/src/logs/logs-v2.controller.ts`, `LogsV2Controller`) implements
  the new async stage → queue → background-process flow exclusively (no legacy branch inside it).
  Same query params (`sessionId`, `type`, `parentSessionId`, `workflowRunId`; plus the optional
  sub-agent meta `agentDescription` / `workflowPhase` since hook `2.31.0`) and the same three
  structural `400` checks v1 had, but the NDJSON line-parsing moves out of the request path
  entirely: a bad line becomes a `status='failed'` `upload_queue` row instead of aborting the
  request. The `201` response body is `{ warnings: string[] }` — one message per outstanding
  `failed` row for the calling API key's user, from a *previous* upload's failure.

The URL itself is the version signal — no version-detection logic needed on either side. Hook
`1.7.0`+ simply builds its upload URL against `/api/v2/logs` instead of `/api/v1/logs`
(`uploadFile()`, one literal path change).

The same reasoning made append uploads (hook `3.3.0`+) a **separate route**,
`POST /api/v2/logs/append`, rather than a new query param on `POST /api/v2/logs`: an older server
ignores unknown params, so a delta sent there with a `startLine` param would be stored as the
whole transcript — silent data loss. On a separate route an older server answers `404` (or `413`,
see the 3.3.0 row below), which the hook reads as "append not supported" and falls back to the
full upload. Details: § "`POST /api/v2/logs/append`" below.

The v2 route's query and response shapes are typed in `server/src/logs/logs-v2.controller.ts` (rules in
`docs/knowledgebase/server-endpoint-map.md`); see `docs/knowledgebase/hook-system-overview.md` for
the general hook architecture (including the `broken-upload-file` recommendation rule this
mechanism feeds).

---

## Compatibility matrix

| Hook version | Route called | Success response | Broken-upload error visibility |
|---|---|---|---|
| `< 1.7.0` (any un-upgraded hook) | `POST /api/v1/logs` | none — the route was removed and answers `404` | Every upload fails: the hook logs a `fail` line per file and counts it in `failedCount`. Nothing is stored until the hook is upgraded |
| `>= 1.7.0` | `POST /api/v2/logs` | `201`, `{ warnings: string[] }` | No synchronous `400`. The bad file is staged, queued, and later marked `status='failed'` by the background scheduler; the *next* upload's response `warnings` array carries a message for it, which the hook turns into a `broken-upload-file` recommendation (`upsertRecommendation(cwd, { rule: 'broken-upload-file', ... })`) — surfaced via the existing `hook-status` → `HookStatePage.tsx` flow, the same mechanism `timeout-on-upload` already uses. Also visible directly in the Admin Panel's Upload Queue tab, and in the Error Logs tab via the scheduler's `Logger.error()` call on failure |
| `>= 2.22.0` | `POST /api/v2/logs` + `snapshotId` / `snapshotFull` on the root `artisyn` upload | `201`, `{ warnings, unknownSnapshotId? }` | As `>= 1.7.0`; an invalid id is ignored, never a `400` — see the harness snapshot section below |
| `>= 2.26.0` | `POST /api/v2/logs` + `okfSnapshotId` / `okfSnapshotFull` on the root `artisyn` upload | `201`, `{ warnings, unknownSnapshotId?, unknownOkfSnapshotId? }` | As `>= 1.7.0`; an invalid id is ignored, never a `400`; a server without OKF support ignores the params — see the OKF snapshot section below |
| `>= 2.27.0` | `POST /api/v2/logs` also with `type=tool-calls`; plus `GET /api/v2/tool-monitoring/config` | unchanged | As `>= 1.7.0`; a server without Tools/MCP support stores `tool-calls` as an inert generic log and answers the config route `404` (read as "no config") — see the CLI tool wrapper section below |
| `>= 2.28.0` | unchanged — the root `artisyn` upload's `harness-snapshot` line gains optional `gitStatus` on `skills[]` / `agents[]` / `systemContext.files[]` and skill entries of source `org-synced` | unchanged | As `>= 1.7.0`; any server stores the snapshot body verbatim, so the new fields need no server change. A server older than this change lists org-synced skills in Harness usage as never-used rows — see the harness snapshot `gitStatus` / `org-synced` section below |
| `>= 2.29.0` | unchanged uploads (chunk lines gain `hookVersion`, `spans` lines from `/v1/traces` when traces are on); plus `POST /api/v2/otel-realtime` | `200`, `{ accepted, cursor, minIntervalMs, ignored? }` | Realtime is best-effort: a `404` (older server), `401` or `403` disables it for 1 h, a `409` (foreign session) stops it for that session, a `413` halves the batch once; chunks still upload as before — see the OTEL realtime section below |
| `>= 2.30.0` | unchanged — the root `artisyn` upload gains `otel-status` lines at `Stop` / `SessionEnd`; chunk lines gain `receiverVersion` | unchanged | As `>= 1.7.0`; an older server stores `otel-status` as an inert artisyn line (it is not an activity type, so session times are not moved on a new server) — see "Hook ↔ OTEL receiver" below |
| `>= 2.31.0` | `POST /api/v2/logs` + optional `agentDescription` / `workflowPhase` on `claude-subagent` uploads (plain and chunked) | unchanged | As `>= 1.7.0`; an invalid, empty or repeated value is ignored, never a `400`; an older server ignores both params — see the sub-agent meta section below |
| `>= 3.1.0` | unchanged — the root `artisyn` upload's `okf-snapshot` line gains optional bundle `okfVersion` / `title` / `description` and file `meta` | unchanged | As `>= 1.7.0`; any server stores the body verbatim and an older one ignores the fields; the snapshot id changes once (one full resend) — see "OKF snapshot metadata" below |
| `>= 3.2.0` | `POST /api/v2/logs` + optional `contentSha256` (single upload and chunk 0) and `uploadFeedback=1` (every request) | `201`, `{ …, failedUploads?, sessionDeleted? }` (only when `uploadFeedback=1` was sent) | As `>= 1.7.0`, plus: a body that does not match its `contentSha256` fails server-side (`content-hash-mismatch`), and that failure and any other server-side failure of the caller's uploads come back in `failedUploads`, which makes the hook re-send those files; a deleted session answers `sessionDeleted: true`. An older server ignores both params and sends neither field — see "`contentSha256` / `uploadFeedback`" below |
| `>= 3.3.0` | `POST /api/v2/logs/append` for the new lines of `claude` / `claude-subagent` files (falls back to `POST /api/v2/logs`) | `201`, same shape as a single `POST /api/v2/logs` upload | As `>= 3.2.0`; a delta that does not fit the stored log is never a synchronous error: it fails server-side as `upload-full` and comes back once in `failedUploads`, and the hook re-sends the whole file. An older server answers the unknown route `404` — or `413` when its 512,000-byte global text parser sees the body first — and the hook uploads the full file and turns append off for that server for 1 h (`append-off.json`). Deltas are capped at 512,000 bytes uncompressed for exactly that reason — see "`POST /api/v2/logs/append`" below |
| `>= 3.4.0` | unchanged — `prompt_start` no longer carries `context`; the `log-hub.json` `context` key is not read | unchanged | As `>= 3.3.0`; nothing changes for any server. A newer server ignores `prompt_start.context` from older hooks (stores the line verbatim, no projection) and takes session tags from OTEL resource attributes instead — see "`context` removed — session tags from OTEL" below |
| `>= 3.5.0` | unchanged routes — the `harness-snapshot` line sends personal entries as metadata only; config is read only from the installed root (`serverUrl` / `apiKey` still from either config file, the local one winning) | unchanged | As `>= 3.4.0`; every server stores the metadata-only snapshot as it stores a full one, so no server change is needed and the hook keeps working against old servers. A server with the 2026-12-04 hardening also strips those bodies for non-owners of sessions uploaded by older hooks — see "Hostile-repository hardening and the ingest contract (hook `3.5.0`+)" below |
| `>= 3.6.0` | unchanged routes — the `harness-snapshot` line gains optional top-level `denyReadRules: {rule, source: 'user'\|'project'\|'local'}[]` (the `Read(...)` entries of `permissions.deny`; the uploaded body carries only `project` entries, and omits the field when there are none) | unchanged | As `>= 3.5.0`; an older server stores the body verbatim and ignores the field. A server with the transcript secret audit reads it only when present and uses it as a repo's default secret-file list; an older hook sends none and the setting page says why. The snapshot id changes only when a `Read(...)` deny rule exists — see `algorithms/harness-snapshot.md` rule 13 |
| `>= 4.2.0` | unchanged routes — `claude` / `claude-subagent` bodies (full, chunked and append) carry base64 binary payloads as stubs: `source` `{type:"base64", media_type, data:"", bytes, width?, height?}`, `toolUseResult.file` `{…, base64:"", bytes, width?, height?}`; `contentSha256` and the chunked-resume hash cover the stripped body sent, the append state (`appendBytes` / `appendLines` / `appendSha256`) still the raw local file | unchanged | As `>= 3.3.0`; the stub is ordinary JSON, so an older server stores it and counts the image with 0 bytes and no dimensions. A newer server strips uploads of older hooks itself, so their rows look the same — see [transcript-binary-stub](algorithms/transcript-binary-stub.md) |
| `>= 4.3.0` | unchanged routes and shapes — a session that moved out of its launch repo reports the launch repo's values (`git` block, register `gitRoot`, job `cwd` / `gitRoot`); a session launched outside any git checkout sends nothing | unchanged | As `>= 4.2.0`; every receiver and server accepts the values, since only their content changes. A sibling repo no longer gets a repository row from a moved session; the server's `git: null` + `cwd` path stays for older hooks — see "Session anchor" under "Hostile-repository hardening" and the `4.3.0` row of "Hook-side behaviour history" |
| `>= 5.0.0` | unchanged routes, query params and responses — the root `artisyn` upload gains `okf-external-snapshot` lines (one per OKF knowledge base outside the session repository, full line only on first sight in the session and on change); the plugin payload becomes bundled JS + `wasm/`; Node.js ≥ 22 for `install` / `upgrade` | unchanged | As `>= 4.3.0`; an older server skips the new line (unknown type, no `timestamp`) and the upload succeeds. The in-repo `okf-snapshot` line and id are byte-identical to 4.x — see "`okf-external-snapshot` — external OKF knowledge bases (hook `5.0.0`+)" below |
| `>= 5.1.0` | unchanged routes, query params, payloads and responses — only how the hook reaches the server (outbound proxy) and reads local files changes; a `harness-snapshot` id may change once (frontmatter parsed better) and is re-sent in full, as on any catalog change | unchanged | As `>= 5.0.0` |
| `>= 5.2.0` | unchanged routes, query params, payloads and responses — only the plugin payload changes: minified thin entries plus one shared `scripts/core.js`, the plugin's `README.md` / `INSTALL_HOOK.md` / `HOW_HOOK_WORKS.md`, `core.js` in the receiver `bin/` set, a per-user Node compile cache `~/.artisyn/compile-cache/`; source maps only as the release asset `log-hub-hook-<hook version>-sourcemaps.zip` | unchanged | As `>= 5.1.0`; the server serves the tarball as before and older installers install it (every file extracted, `--self-check` passes) — see the `5.2.0` row of "Hook-side behaviour history" |
| `>= 5.2.1` | unchanged routes, query params, payloads and responses — only how the hook dials an IPv6-literal `serverUrl` changes | unchanged | As `>= 5.2.0` |
| `>= 5.2.2` | unchanged routes, query params, payloads and responses — only the local Node.js warning threshold changes | unchanged | As `>= 5.2.1` |
| `>= 5.2.3` | unchanged routes, query params, payloads and responses — only the installer changes (no question without a terminal) | unchanged | As `>= 5.2.2` |

The route requires `ApiKeyAuthGuard` (the `X-API-Key` header). Since 2026-12-10
(otel-loss-waf-heal FR-11) it reads its body as **raw bytes**: `logs.module.ts`'s `configure()`
registers `express.raw({ type: ['application/x-ndjson', 'text/plain'] })` at `getLogsBodyLimit()`
(2500 MB by default, `LOGS_MAX_BODY_MB`, see `server/src/common/logs-body-limit.ts`) for
`LOG_INGEST_ROUTES` (`POST api/v2/logs` and `POST api/v2/logs/append`). Every hook sends
`application/x-ndjson`; any other media type reaches the controller without a body and gets the
empty-body 400 (an older server parsed a JSON / urlencoded body and gave the same 400).

The route accepts a **gzip- or zstd-compressed** request body, in either of its two forms:

- with `Content-Encoding: gzip` / `zstd` (zstd only when the server's zlib has it; the answer
  header `X-LogHub-Accept-Encoding: zstd, gzip` says so);
- with that header stripped by an intermediary — recognised by the `1f 8b` / `28 b5 2f fd` magic.

`readIngestEncodingHeader` (`server/src/logs/gzip-sniff.middleware.ts`, registered in
`AppModule.configure()` ahead of `LogsModule`'s parser) answers 415 for any other encoding,
remembers the declared header and removes it, so body-parser never inflates. The controller's
`checkIngestBody` then answers synchronously, without inflating: `400 Malformed <encoding>
request body` when a declared body lacks its magic, `413` when the inflated size the body declares
(gzip ISIZE, zstd `Frame_Content_Size`) passes `LOGS_MAX_BODY_MB` or its declared ratio passes
`LOGS_MAX_GZIP_RATIO` past 16 MiB, and the empty-body 400 (also for a declared size of 0). The
body is staged as received (`.raw.gz` / `.raw.zst` / `.raw`) and the upload-queue worker inflates
it under the same bounds; a body that lies about its size or is corrupt past its magic is answered
`201` and its row fails later as `error_kind = 'file'` (the hook's broken-file warning). An old
hook that only ever sends plain or honest gzip bodies gets every answer it had before.

### Per-route body limits

`server/src/common/body-limits.ts` splits the body-size limits four ways (an oversize body → `413`
from body-parser):

| Routes | Limit | Registered in |
|---|---|---|
| Log ingest — `LOG_INGEST_ROUTES` (`POST api/v2/logs`, `POST api/v2/logs/append`; v1 was removed) | `getLogsBodyLimit()` (`LOGS_MAX_BODY_MB`, default 2500 MB) on the wire; the declared inflated size is checked by the controller | `LogsModule.configure()` — `raw({type:['application/x-ndjson','text/plain']})` (2026-12-10; json / text / urlencoded before) |
| Hook JSON APIs — `HOOK_API_ROUTES` (`POST api/v2/turn-end-cost-advisor`, `POST api/v2/session-attribution`, `POST api/v1/log-echo`, `POST api/v2/otel-realtime`) | `HOOK_API_BODY_LIMIT` = 1,048,576 bytes | `AppModule.configure()` |
| Browser probe of the profiling mode — `TAB_SUMMARY_ROUTE` (`POST api/v1/perf/tab-summary`, not called by the hook) | `TAB_SUMMARY_BODY_LIMIT` = 16,384 bytes, JSON only | `AppModule.configure()` |
| Everything else | `GLOBAL_BODY_LIMIT` = 512,000 bytes | `AppModule.configure()` — the global json/urlencoded/text parsers `.exclude()` the routes above |

`PostTurnAnalysisController` exposes only `GET config`, so it has no entry. A hook that sends a
larger body to one of the hook JSON APIs gets a `413`. Before this split every route used
`getLogsBodyLimit()`. When a
new hook-called `POST` route is added, add it to `HOOK_API_ROUTES`, or it silently falls under the
500 KB global limit.

Every parser (and the ingest encoding middleware, session and passport) is wrapped in `throwMiddlewareErrors()`
(`server/src/common/middleware-errors.ts`). Without it a `next(err)` reaches
`@nestjs/serve-static`'s Express error handler, which rewrites any error on an `/api/*` route to
`404 Cannot POST …` — so a 413 or a malformed-body 400 arrived as 404. The wrapper throws inside
Nest's middleware proxy instead, and `HttpExceptionFilter` answers with the real status. A new
`next(err)`-style middleware on an `/api/*` route needs the same wrapper. The shared e2e app is
built with `Test.createTestingModule()`, which has no serve-static layer, so only the scenario
stand (a real `main.ts` bundle) exercises this.

### Uploads into another user's session

A session belongs to the user who owns any `logs` / `logs_otel` row with that `session_id`; with
no row, it has no owner yet. An upload by a *different* user into an owned session is not stored,
and the response stays a success so old hooks are not broken by a new status code:

- **`POST /api/v2/logs`** — the controller calls `findSessionOwnerId` before `saveRawUpload` (and
  before `saveChunk` on every chunk of a chunked upload). For a foreign session it stages nothing
  and returns `201 { warnings: [FOREIGN_SESSION_WARNING(sessionId), ...pending] }` (chunk path:
  `{ complete: true, warnings }`). The text, from `server/src/logs/upload-warnings.ts`, is
  `Upload for session <sessionId> was rejected: the session belongs to another user. The data was not stored.`
- **Race with the worker** — `LogsService.upsert()` re-checks inside its transaction under
  `pg_advisory_xact_lock(hashtextextended('session-owner:' || $sessionId, 0))` and returns
  `{ status: 'foreign-session' }` before any write. The queue worker then sets the row to
  `status = 'rejected_foreign_session'` with the warning in `errorMessage`, deletes the staged file
  and records a `failure` measurement.
- **Delivery** — `getPendingWarnings` returns such rows with `warning_delivered = false` and flips the
  flag in the same `UPDATE … RETURNING`, so each rejection reaches the hook exactly once (in the
  `warnings` of a later upload). `failed` rows keep their existing behaviour.
- The server logs `upload rejected: foreign session sessionId=<id> userId=<n> ownerId=<m>`. The
  admin Upload Queue tab shows the status as `Rejected: foreign session`; `clearFailed` /
  `reprocessFailed` stay limited to `failed` rows.

No hook change is needed: the contract is the existing `201 { warnings: string[] }` shape that any
hook `>= 1.7.0` already reads.

---

## Known limitation: a reverse proxy's own body-size cap is invisible to this app

`LOGS_MAX_BODY_MB`/`getLogsBodyLimit()` only govern the NestJS/Express layer. A reverse proxy
sitting in front of the app (e.g. nginx) enforces its own body-size cap independently, and that
cap is enforced *before* a request ever reaches this middleware — the app has no way to detect or
negotiate it. nginx's `client_max_body_size` defaults to **1MB**; a request over that gets nginx's
own `413 Request Entity Too Large` HTML error page (distinguishable in a client-side log from the
app's `413` by the `nginx/<version>` string in the response body — no Node/Express involvement at
all).

This was diagnosed from a real hook.log: a **1.2MB** upload was rejected with exactly that nginx
error page, on a deployment whose app-level limit was already far larger (the then-current 50MB).
Raising `LOGS_MAX_BODY_MB` alone does nothing for a deployment sitting behind such a proxy — the
proxy's own cap must be raised too, and that proxy is not part of this repo (no nginx config or
docker-compose service exists here; it is external infra managed separately from this codebase).

**Mitigation applied hook-side (`2.6.1`+):** since the app-level limit can't compensate for an
unknown, externally-managed proxy cap, `upload-logs.js`'s `CHUNK_SIZE_BYTES` was lowered from
10MB to **900KB** — comfortably under nginx's 1MB default with headroom for headers/query params.
Every upload (chunked or single-request) is capped at that size per HTTP request regardless
of the app-level `LOGS_MAX_BODY_MB` value, so a hook talking to a deployment behind a
default-configured nginx no longer 413s.

**Refined in `2.8.0`: `CHUNK_SIZE_BYTES` is now the budget for the *on-the-wire* body, not
for the payload.** Because bodies are gzipped (see the gzip section above), one sub-900KB request
now carries several MB of NDJSON — the proxy-safety property is unchanged while the request count
for a large transcript drops by roughly an order of magnitude. The chunk splitter therefore *plans*
slices by predicting how much uncompressed data compresses to under the budget, and re-compresses a
slice smaller when it overshoots (`planCompressedSlices()`); `totalSize` and the server-side
`upload_queue.size_bytes` keep counting uncompressed bytes, so nothing server-side changes meaning.

A proxy configured *even more* restrictively than the 1MB default is also handled now, which is the
part the paragraph above said the hook did not do: an `HTTP 413` on a chunk halves the in-call wire
budget (floored at 128KB), re-plans the whole file at the smaller budget and restarts from chunk 0
with a fresh `uploadId`, at most twice per call. The hook still cannot *discover* the limit in
advance — it fails one request and retries smaller, exactly as suggested here.

---

## Hook ↔ OTEL receiver (hook `2.3.0`+; shared receiver `2.30.0`+)

The same compatibility rule applies to a second, purely local interface: the hook talks to
`otel-receiver.js` over `POST http://127.0.0.1:<port>/artisyn/*`. Both sides ship in the same
plugin tarball, but they are **separate long-lived processes**: a receiver spawned at
`SessionStart` outlives the hook run that started it and keeps serving later sessions until its
idle timeout. Since hook `2.30.0` one receiver serves **every repo of the OS user**, so a session
running hook `N` can meet a receiver spawned by another repo's hook at `N-1` or `N+1`, and neither
side may assume otherwise. Design: [otel-receiver.md](otel-receiver.md).

There are two modes, chosen by the hook alone (`resolveOtelPort`): **shared** when
`~/.artisyn/otel/port.json` exists, **legacy** (per project, `otelReceiverPort`) otherwise.

### Shared mode (hook `2.30.0`+)

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /artisyn/hello` | none | `{clientNonce, ownerHash}` | `200 {serverNonce, proof, receiverVersion, contract:1, capabilities[]}` · `409 {error:'owner-mismatch'}` |
| `POST /artisyn/register` | `x-artisyn-auth` | contract 1 (below) | `200 {ok, receiverVersion, contract, capabilities, rebound}` · `400 {error:'bad-request', reason}` · `401 {error:'unauthorized'}` |
| `POST /artisyn/session-status` | `x-artisyn-auth` | `{sessionId}` | `200 {receiverVersion, registered, received:{logs,metrics,spans}, firstRecordAt, pending, forward}` · `401` |
| `POST /artisyn/shutdown` | `x-artisyn-auth` | `{}` | `200 {ok}` then exit · `401` |
| OTLP `POST /v1/logs\|metrics\|traces` | none (unchanged) | OTLP JSON | `200` after the local write |

- **Hello / auth.** HMAC-SHA256 keyed by `~/.artisyn/otel/token`:
  `proof = HMAC(token, "srv\n"+clientNonce+"\n"+serverNonce)` is verified by the hook before it
  sends anything secret; each authenticated request carries
  `x-artisyn-auth: v1 <serverNonce> <HMAC(token, "cli\n"+serverNonce+"\n"+urlPath+"\n"+sha256hex(rawBody))>`
  with a single-use nonce (30 s TTL). A bad proof, a non-JSON or non-200 hello or a `409` is a
  `port-conflict` for the hook: one `warn`, no register.
- **Register contract 1.** `{sessionId, gitRoot, otelDir, hookVersion, contract:1, repoKey,
  signals:{logs,metrics,spans}, uploader, realtime|null}`. Required: `sessionId`, `gitRoot`,
  `otelDir` (absolute), `hookVersion`; unknown fields are ignored; `uploader` must be a real
  `send-logs-hook.js` under `gitRoot` or `~/.claude/plugins/` (else
  `400 reason:'uploader-not-allowed'`). A future contract adds fields and bumps `contract` only for
  a change an old receiver would misread.
- **`realtime.keyPath` instead of `realtime.apiKey` (hook `4.1.0`+, still contract 1).** A hook
  `4.1.0`+ sends `realtime:{enabled, serverUrl, intervalMs, keyPath}` — `keyPath` = the absolute
  path of the installed root's `.artisyn/config/log-hub.local.json` — and no `apiKey`. A receiver
  `4.1.0`+ with a valid `keyPath` reads the target from that file and its sibling `log-hub.json`
  and ignores any `apiKey`; without one (an older hook) it keeps the sent `apiKey` in memory only.
  `registry.json` entries persist `apiKey: ""` plus `keyPath` / `keySource`; an old-format entry
  (a key, no `keyPath`) loads and is rewritten keyless at the next flush. Cross-version:
  - older receiver + new hook: the unknown `keyPath` is dropped (`normalizeRealtime`), uploads are
    unaffected, realtime for that repo is off until the receiver is replaced (below);
  - older receiver loading a new-format registry: sees `apiKey: ""` (its `sha256` of the field
    does not throw), ignores the extra fields, no realtime for those entries until a re-register;
  - new receiver + older hook: the key from the body, in memory; after a receiver restart the key
    comes from the derived `<gitRoot>/.artisyn/config/log-hub.local.json`.
- **Capabilities** = `['shared','auth-v1','spans','realtime','forward','session-status']`, plus
  `'upload-queue-v1'` since `3.0.0` (below). A hook
  compares them with what the session needs (`session-status` always, `spans` with traces,
  `realtime` when on). Anything missing → **one `warn` per session**: the older receiver keeps
  running and serving until it is replaced (below) or idle-exits. New behaviour is still always
  announced as a new capability string, never by changing an existing one.
- **Replacing an older shared receiver (hook `4.1.0`+).** Hooks `2.30.0`–`4.0.x` never stop, kill
  or restart a shared receiver. A hook `4.1.0`+, at `SessionStart` and at the `UserPromptSubmit`
  re-arm only, stops a shared receiver whose hello `receiverVersion` is **older** than its own (an
  unknown version is never older) with the authenticated `POST /artisyn/shutdown`, spawns its own
  copy and waits up to 90 s for a hello; per OS user at most once a minute, and not again after 3
  failures for the same version pair (`~/.artisyn/otel/receiver-replace.json`). The installer
  `4.1.0`+ does the same at install / upgrade. Since only a newer hook stops an older receiver and
  older hooks stop none, two versions on one machine never take turns restarting it. Details:
  [otel-receiver.md](otel-receiver.md) § "Replacing an older shared receiver".
- **Session status.** Asked at `Stop` and `SessionEnd`. A receiver without the `session-status`
  capability, or a `404`, makes the hook report `reason:'unknown'`, `detail:'no-session-status'`.
  An unknown session → `registered:false` with zero counts.

### Legacy mode (hooks `≤ 2.29.0`, or no `port.json`)

**Caller side (`otel-register.js`) — every outcome is non-fatal, and nothing is ever retried.**

| Receiver response | Hook behaviour |
|---|---|
| `200 {"ok":true,"receiverVersion":"<v>","port":<n>}` | Success. If `receiverVersion` parses and is **older** than the caller's own `version.json`, one `hook.log` `warn` line naming both versions, then the throttled **stale-receiver restart** (authenticated by owner: `POST /artisyn/shutdown`, port wait, spawn of the hook's own copy — [otel-receiver.md](otel-receiver.md) § "Stale receiver restart"). An unparseable or absent version produces no warning and no restart (an unrecognisable version must not manufacture one). |
| `409 owner-mismatch` | One `warn` line naming the port and the owning repo — see [otel-receiver.md](otel-receiver.md) § "The `409 owner-mismatch` guard". |
| `404` | **Silent.** This is exactly what a pre-`2.3.0` receiver returns: it has no `/artisyn/register` route. Treating it as an error would make every upgrade-in-flight session log noise. |
| `ECONNREFUSED` / any socket error / any other status | Silent. "No receiver is running" is the normal case, and the spawn that follows the register call is what fixes it. |

The register POST is bounded by `REGISTER_TIMEOUT_MS` (2 s), so it can never hang a hook run
regardless of what is (or isn't) listening.

**Receiver side — tolerant of unknown and missing fields.** Unknown body fields are ignored, so a
newer hook may add fields freely. Every field except `gitRoot` may be absent; only a missing
`gitRoot` (or a `sessionId` failing the `^[A-Za-z0-9._-]{1,128}$` allow-list) is a `400`. `gitRoot`
cannot be optional — it *is* the owner check.

### Why old hooks keep working (FR-A11)

- **Old hooks never read the shared port.** A `≤ 2.29.0` hook reads only its repo's
  `otelReceiverPort` and runs its own per-project receiver there, side by side with the shared one.
  Each Claude Code session exports to the endpoint its effective settings name, so a repo with an
  old hook keeps working exactly as before on Claude Code `< 2.1.282`.
- **An old hook that reaches the shared port anyway** (a stale `otelReceiverPort`): its
  unauthenticated register or shutdown gets `401`, the shared receiver keeps running, and the old
  hook's restart path spawns a copy that hits `EADDRINUSE` and exits 0. No data is misfiled: a
  shared receiver routes only by registration or `artisyn.repo` tag.
- **Mixed hook versions on one machine (hook `4.0.0`, FR-11).** Since 4.0.0 the hook itself creates
  the per-user state on the first `SessionStart` in a home
  ([otel-receiver.md](otel-receiver.md) § "Per-user state bootstrap"), so the installer is no longer
  required for shared mode. Every combination keeps working:
  - a repo with a hook `≤ 2.29.0`: unaffected. It never reads `port.json` and keeps its own
    per-project receiver;
  - a repo with a hook `2.30.0`–`3.x`: from its next session it finds the `port.json` a 4.0.0 hook
    wrote and works in shared mode, exactly as after an installer run, and registers with the shared
    receiver whatever that receiver's version is. It never writes `bin/` or `repos.json`, so it
    cannot break them. Without a `port.json` (no 4.0.0 hook and no installer ran in this home) it
    stays in legacy mode with one `warn` "run the installer to enable the shared receiver";
  - an older installer run later in any repo reuses the existing `port.json` and `token` and may
    rewrite `bin/` with an older copy; the next 4.0.0 `SessionStart` upgrades it again (`bin/` is
    never downgraded by a 4.0.0 hook);
  - the 4.0.0 installer writes the home only by running the hook's bootstrap, so it follows the same
    reuse / never-downgrade rules as a session (plus its explicit re-pins);
  - a 4.0.0 hook whose bootstrap fails (read-only home, no free port within 1 s, a lock held past its
    timeout) runs that session in legacy mode with one `warn` naming the step;
  - first sessions in two repos at the same moment end up with one port (`wx` create, the loser reads
    the winner), one token, both `repos.json` entries (lock) and the newer `bin/`;
  - the per-user files keep their `version:1` shapes; the new `~/.artisyn/otel/.bootstrap.lock` and the
    repo-local `otelPortPin` key are ignored by older hooks and installers.
- **A shared receiver of an older `2.30.x`** meets a newer hook: capability `warn` (above); a hook
  `4.1.0`+ also replaces it at the next `SessionStart` or prompt.
- **Mixed `4.0.x` / `4.1.0` hooks (FR-5, FR-8).** A `4.0.x` receiver accepts the `4.1.0` register
  body (it drops `keyPath`, so that repo has no realtime until the receiver is replaced) and loads a
  keyless `registry.json`; a `4.1.0` receiver serves a `4.0.x` hook with the key from its body. Both
  hooks upload through either receiver. The `4.1.0` hook replaces a `4.0.x` receiver; a `4.0.x`
  hook never touches a `4.1.0` one. Pinned by `s-compat-01` with a frozen `4.0.0` fixture.
- Pinned by `s-compat-01` with the frozen `2.28.0` fixture (the last released per-project hook) and a
  frozen `3.x` fixture, on a fresh fake home with no installer run.

### The `otel-status` event (hook `2.30.0`+, hook → server)

At `Stop` and `SessionEnd` the hook appends one line to the session's artisyn log before that
upload (write rule: algorithm [otel-status-reason](algorithms/otel-status-reason.md)):

```json
{"type": "otel-status", "timestamp": "<ISO>", "sessionId": "<id>",
 "state": "ok|partial|none", "reason": "<reason>|null", "detail": "<string>|null",
 "received": {"logs": 0, "metrics": 0, "spans": 0, "firstAt": "<ISO>|null"},
 "claudeVersion": "<v>|null", "forward": "ok|degraded|off",
 "hookVersion": "<v>", "receiverVersion": "<v>|null"}
```

| Combination | Behaviour |
|---|---|
| Hook `< 2.30.0` → any server | No event; `session_stats.otel_*` stay `NULL`, shown as `no-status` (generic "no OTEL" message) |
| Hook `2.30.0` → server older than this change | The line is stored with the artisyn log and otherwise ignored; no route or status changes |
| Hook `2.30.0` → server with this change | `extractOtelStatus` → `upsertSessionOtelStatus`: the latest `timestamp` wins, an unknown `state` / `reason` is stored as `unknown`; `otel-status` is in `NON_ACTIVITY_LINE_TYPES`, so it never moves the session's end time ([otel-tabs.md](otel-tabs.md) § "OTEL coverage and status") |

### Upload jobs: capability `upload-queue-v1` and `send-logs-hook.js --run-job` (hook `3.0.0`+)

A `3.0.0` receiver adds `upload-queue-v1` to `capabilities` (hello, register and `heartbeat.json`):
it can hold the uploader role over `~/.artisyn/upload/` and run upload jobs. Two local contracts
come with it ([upload-job-queue.md](upload-job-queue.md)):

- **Hook → receiver: the job file** (`schema: 1`, `uploaderContract: 1`). A hook hands off only
  when `heartbeat.json` is fresh (≤ 15 s), lists `upload-queue-v1` and has `uploadContract` ≥ the
  contract it writes; otherwise it uploads in process as before. A job never carries the API key.
- **Receiver → uploader: `node <job.uploader> --run-job <jobPath>`.** No stdin, argv parsed before
  the stdin read (like `--otel-sweep`). The uploader is the **job's own repo's**
  `send-logs-hook.js` (re-checked with `isAllowedUploader`), so each repo uploads with its own hook
  version. Exit codes: `0` done, `10` retryable, `11` permanent (job in `failed/`), `12` busy, `13`
  dropped; anything else is a crash.

| Combination | Behaviour |
|---|---|
| Hook `< 3.0.0`, any receiver | Never reads the queue or the heartbeat: uploads in process as before. Its `Stop` / `SessionEnd` and a `3.0.0` job of the same repo never upload at once — both take the per-repo `.upload.lock` |
| Hook `3.0.0`, receiver `< 3.0.0` (no heartbeat) | In-process fallback (`Stop` as before; `SessionEnd` waits 800 ms for the lock and otherwise leaves a job). The hook also spawns its own `3.0.0` receiver (no hello, throttled to once a minute): it takes the uploader role, finds the port busy and stays up queue-only, so the next hook run hands off |
| Hook `3.0.0`, receiver `3.0.0` | Hand-off: `Stop` / `SessionEnd` write a job and exit; the receiver runs it |
| Newer job contract, older receiver | The receiver leaves the job in the queue untouched (never moves it to `failed/`) and it never blocks the idle exit, so a newer receiver takes over |

New uploader behaviour is announced by a new `uploaderContract` / capability, never by changing
what an exit code or an existing job field means.

Practical consequence for future changes: a new field in a register payload, a new response field
or a new capability is always safe, as long as `ok` / `receiverVersion` / `error` / `capabilities`
keep their meaning. Removing or repurposing any of those, or making a previously optional request
field required, is a breaking change and needs the same treatment `v1`/`v2` got above — a new
route (or a new `contract`), not an in-place edit.

---

## `perToolDetailSupported` — MCP per-tool detail capability flag (hook `2.7.0`+; moved to the snapshot root in `2.22.0`)

A third capability-versioning problem, distinct from both routes above: the hook's MCP reporting
(originally the standalone `mcp-config` synthetic event; since hook `2.22.0` the `mcpServers` array
of the `harness-snapshot` body — see `hook-system-overview.md`'s "Lines injected into the current session's `artisyn` upload" and the new
snapshot section below) gained per-server `connected`/`tools` fields and a top-level
`perToolDetailSupported: true` flag when the hook added a live `tools/list` probe of each
configured MCP server. **`2.22.0` moved `perToolDetailSupported` from the `mcp-config` event's own
top level to the `harness-snapshot` body's top level** (DD-1) — same name, same meaning, new home;
nothing below in this section changed because of that move except where the flag is read from. The
server needs to tell two zero-shaped outcomes apart that would otherwise look identical:

1. **Old hook** (`< 2.7.0`, or any pre-`2.22.0` hook that never sends a snapshot at all — see
   below) — never attempted the probe. Its MCP payload (the old `mcp-config` event, where one
   exists) simply has no `connected`/`tools`/`perToolDetailSupported` keys at all.
2. **Capable hook, zero result** — the probe ran but the server had 0 tools, or failed to connect
   (`connected: false, tools: []`). This is a real, known count, not missing data.

**The flag, not the version string, is the signal.** `perToolDetailSupported`'s *presence* — not
`hookVersion`, and not whether individual servers report `connected: true` — is what the server
checks. `extractHarnessMcpInventory()` (`artisyn-extractor.ts`) reads it off the loaded
`HarnessSnapshotBody` (DD-10; pre-`2.22.0`, it read the `mcp-config` event instead — same check,
different source object). Rationale: a hook could in principle ship the capability but have it
disabled/fail entirely for a given run, so gating on the hook version string would be one layer
removed from what actually happened on this specific upload.

**Storage and rendering consequence** (`repositories.harness_mcp_per_tool_supported`, "last
self-report wins" — see `db-tables.md`):

| Payload shape | Stored capability flag | Harness Usage report rendering |
|---|---|---|
| No `perToolDetailSupported` key (hook `< 2.7.0`) | Left unchanged (never overwritten with a guess) | Schema-size cell renders `-` (`schemaSizeReported: false`) — "not reported by this hook version", never `0` |
| `perToolDetailSupported: true`, server `connected: false` or 0 tools | `true` | Schema-size cell (if applicable) and per-tool child rows render as real zeros/absence, not `-` |
| `perToolDetailSupported: true`, server `connected: true`, N tools | `true` | Per-tool `tool`-kind child rows with real `schemaSizeTokens` values |

This is the same "distinguish absent-because-old from present-but-zero" shape `hook_version` /
`hook_last_activity` already solve for the Hook State Panel — `perToolDetailSupported` is a second,
independent instance of that pattern, scoped to one feature rather than the whole hook.

Within the `2.7.0`–`2.21.x` range, backward compatibility was automatic and required no
version-detection branching in application code: an old hook's `mcp-config` entries were simply
missing the new fields, which is `undefined` on the parsed object — exactly the same "old hook, new
field absent" shape every other additive event-field change in this hook uses. No new route was
needed for that change, unlike the `v1`/`v2` split above, because an old hook reading a `201` never
inspected `mcp-config`-specific response fields.

**`2.22.0` is a sharper line, by explicit exception (DD-17 in the sysctx-skill-source plan — see
the new section below).** A pre-`2.22.0` hook doesn't send a payload *missing the new field*; it
sends no `harness-snapshot`/`harness-snapshot-ref` line at all, because that whole event replaced
`mcp-config` (and three siblings) outright. Its uploads still succeed, but the session binds to no
snapshot, `harness_mcp_per_tool_supported` is never touched for it, and `perToolDetailSupported`'s
absence in that case is really "no snapshot was reported", not "the probe didn't run" — the two
read the same in storage (the column is left unchanged either way) but have different causes.

---

## `snapshotId` / `snapshotFull` / `unknownSnapshotId` — harness snapshot query params (hook `2.22.0`+)

The harness-snapshot flow (DD-1–DD-9 in
`docs/tasks/done/2026-10-16-sysctx-skill-source/impl-plan.md`; see `hook-system-overview.md`'s
"Lines injected into the current session's `artisyn` upload" and `hook/HOW_HOOK_WORKS.md` for the shape and per-run flow) adds a fourth query param pair to
`POST /api/v2/logs`, on top of the existing `type`/`sessionId`/`parentSessionId`/`workflowRunId`
(and, since hook `2.31.0`, the sub-agent-only `agentDescription`/`workflowPhase` — see below)
and the hook-`1.8.0`+ chunk params — the full query shape is typed in `server/src/logs/logs-v2.controller.ts`:

| Query param | Sent when | Server behaviour |
|---|---|---|
| `snapshotId` | Every upload of the current session's own `artisyn` file, hook `2.22.0`+ | Format-validated against `^[0-9a-f]{64}$` (`SNAPSHOT_ID_RE`); an invalid value is **silently ignored, never a `400`** — same "never break an old or malformed caller" posture as every other query param on this route |
| `snapshotFull=1` | Only when the body's `harness-snapshot` line is the FULL snapshot (the id was unknown to the hook) — a ref-only upload omits it | Gates `upload_queue.harness_snapshot_id` (set only when `snapshotFull==='1'` **and** `snapshotId` is valid) and gates whether the server will even consider answering `unknownSnapshotId` (see below) |

**`unknownSnapshotId` — the response half of the same loop.** Returned, additively, on the
single-upload response and the chunk-complete response only (never on an intermediate chunk,
never on a foreign-session response) when **all four** hold:

1. `snapshotId` is present and format-valid;
2. `snapshotFull !== '1'` (this was a ref-only upload — the server never asks back for what the
   same request just sent in full);
3. no `harness_snapshots` row exists yet for (this API key's `userId`, that id);
4. no `upload_queue` row exists for (`userId`, that id,
   `status IN ('pending','processing','partially_uploaded')`) either — a full snapshot upload still
   in flight also counts as "known", so the hook isn't told to resend something already on its way.

This is `isHarnessSnapshotKnown()` in `server/src/logs/harness-snapshot.ts`, called synchronously
inside `LogsV2Controller.postLogs()`.

**Why this needs a response field at all, unlike the plain-additive fields above.** Every other
field in this document is either purely additive on the request (safe to ignore by an old hook)
or purely additive on the response (safe to ignore by an old hook that doesn't read it). This one
is different: the *hook* needs the server's answer to decide whether to resend a potentially large
body next time, and the server has no other channel to tell it "I don't actually have that id" —
so, symmetrically with `warnings` (the `broken-upload-file` channel above),
`unknownSnapshotId` rides the same `201` JSON the hook already parses. An old hook (pre-`2.22.0`)
never sends `snapshotId`, so condition 1 above never holds for it and it never receives the field
— the same "old hook, new field absent" shape, just gated on the hook choosing to ask rather than
on its version.

**Hook-side consumption (DD-7, DD-19) — self-healing, not a retry.** `upload-logs.js` parses
`unknownSnapshotId` off the `201` body the same way it already parses `warnings`. On the hook side:

- On success with the **full** snapshot sent: the id is added to `harness-state.json`'s
  `knownSnapshotIds` (capped at `HARNESS_KNOWN_SNAPSHOTS_MAX = 20`, most-recent-first) — `rememberSnapshot()`.
- If the response's `unknownSnapshotId` equals the id this upload just sent (ref-only case): the id
  is removed from `knownSnapshotIds` — `forgetSnapshot()` — so the **next** upload of that session
  (the next `Stop`, or the next `prompt-upload-hook.js` run) treats the id as unknown again and
  resends the full body with `snapshotFull=1`.
- `recordSessionSnapshot()` always records the id just sent against the session id in
  `sessionSnapshots`, regardless of outcome — this is what lets `prompt-upload-hook.js` send a
  ref-only upload without ever touching the catalog or the MCP probe (DD-19).

**DD-21's accepted race:** a purge (`deleteOrphanHarnessSnapshots`) can delete the
`harness_snapshots` row between the controller's "known" answer on one upload and the ingest of a
later ref-only upload that relied on it. That session is then bound to an id with no row behind it.
The *next* upload of that session self-heals: the controller (re-checking fresh) now reports the id
unknown, the hook resends the full snapshot, and ingest re-stores the row. A session that never
uploads again simply stays without a usable snapshot — accepted, not fixed, since nothing queries
it again either.

**Pre-`2.22.0` hooks and this whole mechanism:** they send none of `snapshotId`/`snapshotFull`,
so `unknownSnapshotId` is never computed for their uploads (step 1 above fails immediately) and
every other part of this section is a no-op for them — their uploads succeed exactly as before,
with no snapshot bound to the session (DD-17).

---

## `git.root` / `git.worktreeRoot` and `code-inventory` — additive optional fields (hook `2.16.0`+)

Change surface (see [`change-surface.md`](change-surface.md)) needed three new pieces of data from
the hook. **All three are purely additive and optional**, following the same "old hook, new field
absent" shape as `perToolDetailSupported` above — no new route, no version-detection branching in
application code, and an un-updated install keeps uploading exactly what it always did.

### 1. Two new keys on the existing `git` object

`telemetry-hook.js` (`prompt_start`) and `lifecycle-hook.js` (`SessionStart`) already upload
`{ repo, branch, user }`. They now also upload:

| Key | Source | Why |
|---|---|---|
| `git.root` | `getGitRoot()` — `git rev-parse --git-common-dir` | The repo root of the machine that ran the session. Without it the server cannot tell a repo-relative path from an absolute one, so **no** path can be normalised |
| `git.worktreeRoot` | `git rev-parse --show-toplevel` | `--git-common-dir` deliberately returns the **primary** checkout's root, so a session run inside a *linked worktree* would otherwise have every path classified out-of-repo |

The server extracts both with `extractGitRoots(lines)` — a copy of `extractGitBranch`'s shape — into
`logs.git_repo_root` / `logs.git_worktree_root`, exactly as `git_branch` is stored today. Note the
pre-existing shape: the uploaded `repo` is `git.remote || git.root`, so before this change the root
was only ever visible for a repo with no remote.

**Old-hook behaviour:** both columns stay `NULL`, `resolveSessionRepoRoots()` returns no candidate
roots, no changed path can be normalised, and `session_stats.cs_computed_at` stays `NULL` — which
every surface renders as **"No change-surface data"**, never as `0`. That is the intended
degradation: an old install reports nothing rather than something wrong.

### 2. A new `code-inventory` NDJSON event, on its own throttle

`send-logs-hook.js` prepends `{ type: 'code-inventory', projectRoot, trackedFiles, trackedLines,
trackedBinaryFiles, commitSha, branch, capturedAt }` to an upload when its own window has elapsed.
It is deliberately **not** hung off `getHarnessPrefix()`'s fingerprint (CLAUDE.md / skills / agents /
MCP config), which on a working repo almost never changes: this is a **denominator**, and a stale
denominator silently skews every percentage computed from it. A plain time window is the right gate
for a measurement of something that changes with every commit — and, unlike the harness prefix,
there is no once-per-session rule, so a long session legitimately reports a fresh snapshot per
window.

`buildCodeInventory()` returns `null` — never a partial or zeroed record — when the repo cannot be
measured (no git, not a repository, or the common case of a repo with no commits). No event is then
emitted, the server has no snapshot, and the report renders `n/a · denominator unavailable` rather
than a codebase of zero files that would make every percentage `Infinity` or `0 %`.

**Old-hook behaviour:** no event, no `repo_code_inventory` row, `n/a` on the two report indicators.
Every other change-surface figure still works.

### 3. `edit_result` on `PostToolUse`, and one retired field

The same release fixed `lifecycle-hook.js`'s `PostToolUse` branch to read the real payload key
(`input.tool_response`; `input.tool_result` has never existed on a Claude Code payload, so the old
`tool_result` field shipped as `""` on every event this hook has ever written). It is **retired**
rather than repointed: the payload holds file contents, patch text and command output, and the
metric needs four derived numbers, not the bytes.

In its place, `Edit` / `Write` / `MultiEdit` calls — and only those — carry
`edit_result: { filePath, added, removed, changeKind }`, derived **on the machine**. `structuredPatch`,
`originalFile` and every non-edit tool's result are never uploaded (hook `5.6.0`+ also derives
`shell_result` for shell calls, see the version table). `null` for anything else and for
an edit whose payload carries no countable diff, in which case the field is simply absent and the
call stays *uncovered* server-side rather than being recorded as a confident zero-line change.

This is the **only** source of `+`/`−` and `changeKind` for workflow-agent transcripts, whose
`toolUseResult` is never usable. Hook records are an input to extraction, never a patch applied to
an already-computed row: an un-updated install just falls back to `modified` with uncovered lines,
which is why `change_kind` must never be presented as diff *coverage*.

---

## `context` removed — session tags from OTEL (hook `3.4.0`+)

Hook `3.4.0` (a MINOR bump) drops the `log-hub.json` `context` array: `CONFIG_DEFAULTS` /
`CONFIG_TYPES` no longer list it, `getEnvContext()` is gone and `prompt_start` no longer carries a
`context` field. Session labels are set through `OTEL_RESOURCE_ATTRIBUTES` and land in
`session_tags` (`source='otel'`). A config that still has `context` is merged through as an
unknown key and ignored silently — no warning. The installer's `log-hub.json` template has no
`context`, and its legacy `.env` → `log-hub.json` conversion no longer maps `CTX_*`: when it sees
any, it prints one line that they are unused and labels go into `OTEL_RESOURCE_ATTRIBUTES`.
Existing configs are not rewritten.

| Combination | Behaviour |
|---|---|
| Hook `< 3.4.0` → server with session tags | `prompt_start.context` is accepted and stored verbatim, not projected; legacy pairs were moved to `session_tags` (`source='config'`) by the migration |
| Hook `3.4.0` → older server | No `context` field — the optional field is simply absent; nothing else changes |
| Hook `3.4.0` → server with session tags | Tags come only from OTEL resource attributes |

## Hostile-repository hardening and the ingest contract (hook `3.5.0`+)

Hook `3.5.0` (a MINOR bump, task `2026-12-04-public-deploy-hardening`, FR-19 … FR-23) closes the
ways a hostile repository on a developer laptop could redirect uploads, run code or reach a shell
through the hook. The guards live in `hook-guards.js` and `safe-spawn.js`; the installer copies the
URL and `telemetryDir` rules in `artisyn-hooks-installer/src/hardening.ts`.

- **Installed root (FR-19).** Config is read from one root only: the git root of a repo-local
  install (`<root>/.artisyn/marketplace/…`), else `CLAUDE_PROJECT_DIR`'s git root, else `cwd`'s
  git root (callers outside Claude Code). A nested or cloned repository the session `cd`s into no
  longer supplies config, and `resolveTelemetryDir` uses the same root. Upload jobs carry `CLAUDE_PROJECT_DIR` (`JOB_ENV_KEYS`),
  and an `--otel-sweep` run drops the receiver's inherited one, so a receiver started by another
  project's session never redirects a job.
- **Session anchor (hook `4.3.0`+).** The installed root fixes config, but until `4.3.0` the
  per-session values (`hook.log` and state, `prompt_start.git`, the OTEL register `gitRoot` /
  `repoKey`, the upload job `cwd` / `gitRoot`, the transcript slug) still followed the payload
  `cwd`'s git root, so a session that `cd`'d into a sibling repo had its register and every `Stop`
  job refused as `uploader-not-allowed`. Since `4.3.0` every entry point resolves the payload `cwd`
  once (`resolveSessionCwd` in `hook-guards.js`) against the **launch repo** — `resolveInstalledRoot`
  of the launch dir (`CLAUDE_PROJECT_DIR`, else the install root), never of the current cwd. A cwd
  in the launch repo (any subfolder, a strict linked worktree, a non-git folder under it) is kept
  as is; any other cwd — a sibling repo, **a nested clone or submodule inside the launch repo** — is replaced by the launch
  dir, so git runs there and a worktree launch keeps its `worktreeRoot` / branch. A launch dir with
  no `.git` at or above it makes every entry point a silent no-op (exit 0,
  no output, no file, no upload). Details: [hook-system-overview.md](hook-system-overview.md)
  § "Path resolution".
- **`serverUrl` / `apiKey` merge unchanged (backward compatibility).** Both config files are read
  and the local one wins per key, exactly as before 3.5.0, with no warning — a teammate who gets
  hook 3.5.0 through `git pull` with `serverUrl` only in the tracked `log-hub.json` keeps
  uploading. A fresh `install --server-url` writes it into `log-hub.local.json`; `install` /
  `upgrade` never move, clear or rewrite a `serverUrl` already in the tracked file. (A first draft
  of 3.5.0 read them only from the local file and moved the tracked value; the product owner had
  it reverted on 2026-12-05 because it silently stopped uploads for existing checkouts.) Only the
  new `requireHttps` key is local-only — a value in the tracked file is ignored, by the hook and by
  the legacy-mode OTEL receiver's realtime target alike.
- **http and `requireHttps` (FR-20).** A plain `http://` URL to a non-loopback host warns once per
  session (hook) and on every installer run. `requireHttps: true` in `log-hub.local.json` (written
  by the installer when the server URL is https, kept when the user set it) turns that into a
  refusal: the hook treats `serverUrl` as unset, and the installer exits 1 before writing anything.
- **`telemetryDir` (FR-20).** A UNC path or a path that resolves outside the installed root is
  rejected with a `warn` naming the fix, and the default `.artisyn/ai_work_dir/telemetry` is used.
- **Project MCP servers (FR-21).** A `.mcp.json` server is probed only when it is approved in a
  scope Claude Code honours — `enableAllProjectMcpServers` or `enabledMcpjsonServers` in managed,
  user `settings.json`, the project's `~/.claude.json` entry, `.claude/settings.json` or
  `.claude/settings.local.json` — and is in no `disabledMcpjsonServers`. An unapproved one is sent
  unprobed (`connected` / `tools` absent). Probes run without a shell and with a minimal env
  (`PATH`, `HOME`/`USERPROFILE`, `SystemRoot`, `TEMP`/`TMP`, `PATHEXT`, `ComSpec`) plus the server's
  own `env` block.
- **Model names and `claude -p` (FR-22).** `turnEndCostAdvisorModel` / `sessionAttributionLlmModel`
  must match `^[A-Za-z0-9._:\[\]-]{1,100}$` (else the default, with a `warn`), and
  `callLlmAsync` refuses any other value. `claude` is started without a shell: a `claude.exe`
  directly, a `claude.cmd` shim through `cmd.exe /d /s /c` with quoted arguments.
- **Metadata-only personal entries (FR-23).** In the `harness-snapshot` line, skills / commands /
  workflows of source `user`, `plugin` or `org-synced` and project skills / agents git does not
  track have `body: ''`; system-context files that are not `tracked` have no `content`; MCP servers
  with `configSource: 'user'` have `command: ''`, `args: ''` and no `url`. Names, paths, sizes,
  hashes and git status stay. The `snapshotId` is computed before the strip, so it does not change.

### Ingest contract enforced by the server (2026-12-04 hardening)

What a hook must send so the hardened server accepts an upload. Every released hook already does
(measured), so none of these answers is reachable from a valid upload:

| Rule | Answer when broken |
|---|---|
| `X-API-Key` valid | `401`, before the body is read |
| `Content-Encoding` absent, `identity` or `gzip` (`br`, `deflate`, anything else); `zstd` too on `POST /api/v2/logs` (+ append, chunked slices) and `POST /api/v2/otel-realtime` when the server's zlib has it (2026-12-10; the answer header `X-LogHub-Accept-Encoding` says which) | `415` |
| A declared `gzip` / `zstd` body starts with that encoding's magic | `400 Malformed <encoding> request body` (synchronous) |
| `type` one of `artisyn`, `claude`, `claude-subagent`, `claude-otel`, `tool-calls` | `400` naming the field |
| `sessionId` matches `^[A-Za-z0-9._:@-]{1,255}$` | `400` naming the field |
| `uploadId` (chunked uploads) is a UUID | `400` |
| Body not empty: not blank when plain, declared inflated size not 0 when compressed | `400 Request body must not be empty` |
| Wire size within `LOGS_MAX_BODY_MB` (default 2500, 64 in public mode) | `413` |
| Declared inflated size (gzip ISIZE, zstd `Frame_Content_Size`, plain length) within `LOGS_MAX_BODY_MB` | `413` (synchronous, from the declaration; nothing is inflated on the request path since 2026-12-10) |
| Declared ratio (declared size ÷ wire size) within `LOGS_MAX_GZIP_RATIO` (default 100) once past 16 MiB | `413` (synchronous) |
| The real inflated size / ratio within the same limits, and the stream not corrupt past its magic | Since 2026-12-10 (FR-11 of otel-loss-waf-heal): `201`, then the staged row fails in the worker as `error_kind = 'file'` (the hook's broken-file warning). Only a body that lies about its size (patched ISIZE, a zstd frame without `Frame_Content_Size`) or is truncated gets here; before, it was a synchronous `413` / `400` |
| The source has not failed key validation more than `API_KEY_FAIL_LIMIT` times in 10 min | `429` + `Retry-After` (a valid key is never throttled) |

| Combination | Behaviour |
|---|---|
| Hook `< 3.5.0` → any server | Unchanged: reads config at the payload `cwd`'s git root, `serverUrl` from either file, sends full bodies. A hardened server strips the personal bodies for non-owners on read |
| Hook `3.5.0` → older server | Works: the metadata-only snapshot is stored like any snapshot. A `serverUrl` in the tracked file keeps working (both config files are read, the local one wins) |
| Hook `3.5.0` → hardened server | Full feature set |

---

## Telemetry tail sweep and the top-level `cwd` field (hook `2.21.0`+)

Hook `2.21.0` changes two things that cross a version boundary. Neither adds a route, and both
follow the "old side, new field absent" shape above.

### 1. Top-level `cwd` on `prompt_start` / `SessionStart` when not in git

`telemetry-hook.js` (`prompt_start`) and `lifecycle-hook.js` (`SessionStart`) add a top-level
`cwd` field **only when `git` is null** (the folder is not a git repository). With a git context
the payload is byte-for-byte what it was.

| Combination | Behaviour |
|---|---|
| New hook → old server | The extra field is ignored; the session lands with no repository, as before |
| Old hook → new server | No `cwd`; a raw local path in an old hook's `git.repo` (a repo without a remote uploads `git.remote \|\| git.root`) is still recognised by `isRawLocalPath()` |
| New hook → new server | `extractRepoUrls()` (`artisyn-extractor.ts`) takes `git.repo`, else a string `line.cwd`; ingest maps a raw local path to the per-user local identity |

Both inputs end up on the **same** repository row, so mixing old and new hooks in one folder does
not split it. The identity format and the backfill are in [repo-identity.md](repo-identity.md).

**Hook `4.3.0`+ sends nothing for a non-git launch.** A session whose launch dir
(`CLAUDE_PROJECT_DIR`, else the payload `cwd`) is not inside a git checkout is a
silent no-op for every entry point, so these hooks never send a
`git: null` + `cwd` line. A `4.3.0` session that `cd`s into a non-git folder outside its launch
repo is anchored at the launch repo and sends its `git` block. Only hooks `2.21.0`–`4.2.x` still
send the top-level `cwd`; the server keeps handling it for them, and already stored non-git
sessions stay as they are.

### 2. Receiver ↔ uploader: `send-logs-hook.js --otel-sweep`

The receiver now spawns `send-logs-hook.js --otel-sweep --cwd <owner gitRoot>` after 60 s of quiet
and once before idle exit (see [otel-receiver.md](otel-receiver.md) § "Telemetry tail sweep"). This
is a contract between two files of the **same** plugin directory: the receiver launches the
uploader that sits next to it (`path.join(__dirname, 'send-logs-hook.js')`), so a receiver can only
ever start an uploader of its own version. A receiver older than `2.21.0` never sweeps, and its
chunks are shipped by the next `Stop` exactly as before. If the uploader file is missing the
receiver logs `sweep-skip` and carries on.

The same release moves the receiver to a neutral cwd (`os.tmpdir()`, passed by the launcher and
also `chdir`-ed into by the receiver itself, so an old launcher still gets it), drops writes when
the project's otel directory has disappeared (`dir-gone`) instead of recreating it, and adds the
prune guard (chunks whose upload failed this run are never pruned). None of these changes the
upload wire format, so the server needs no version detection.

---

## Call identity on `PostToolUseFailure` / `PermissionDenied` (hook `2.24.0`+)

An additive-field release; no route, no wire-format change, and the server needs no version detection.

- `PostToolUseFailure` adds `tool_use_id` (`input.tool_use_id || null`).
- `PermissionDenied` (split out of the shared `PermissionRequest` branch) adds `tool_use_id` and
  `reason` (`input.reason || null`). Claude Code fires it only for auto-mode classifier denials.
- `PermissionRequest` is unchanged: Claude Code sends no `tool_use_id` for it.

| Combination | Behaviour |
|---|---|
| New hook → old server / old client | The extra fields are ignored |
| Old hook → new client | No `tool_use_id` / `reason`; the viewer attributes the event to its tool call by name + input, as before |
| New hook on an older Claude Code | The fields are present but `null`; same name + input fallback |
| New hook → new client | The viewer joins the event to the call with that `tool_use_id` |

Both server readers of artisyn `tool_use_id` (`extractEditResultRecords` in `artisyn-extractor.ts`
and `change-surface/changed-paths.sql.ts`) filter to `PostToolUse`, so the new ids on other events
are never mistaken for edit records.

## `agentDescription` / `workflowPhase` — sub-agent meta labels (hook `2.31.0`+)

Plan: `docs/tasks/done/2026-10-21-workflow-agent-meta-labels/impl-plan.md` (DD-1–DD-7, DD-15).
Claude Code writes `<agent-id>.meta.json` next to every sub-agent transcript (under `subagents/`
and `workflows/<wf>/`). Besides `parentAgentId` (read since `1.5.0`), it may carry a human
`description` and, for workflow agents, a `workflowPhase`.

- **Hook.** `readAgentMeta(metaPath)` (`send-logs-hook.js`, replaces `readParentAgentId`) reads
  the file once per agent and returns `{ parentAgentId, description, workflowPhase }`; any error
  gives all three `null` (fail-open). Both scans put `agentDescription` / `workflowPhase` on the
  `filesToProcess` entry, and the upload passes them as the trailing `agentMeta` argument of
  `uploadFile` / `uploadFileChunked` / `uploadFileMaybeCompressed` (`upload-logs.js`). Each param is
  appended (`encodeURIComponent`) only when truthy, on the plain upload and on **every** chunk.
  `agentType`, `spawnDepth` and the other `.meta.json` keys are not sent.
- **Sanitising (shared contract).** `sanitizeAgentMeta(v)` — the server copy in
  `server/src/logs/agent-meta-param.ts`, the hook's plain-JS twin in `send-logs-hook.js`
  (`AGENT_META_MAX_LENGTH = 255` on both, keep in sync): a non-string (including a repeated query
  param, which reaches Nest as `string[]`) → `null`; otherwise trimmed; empty → `null`; otherwise
  cut to 255 **code points** (`Array.from`), so a surrogate pair is never split and the value fits
  `varchar(255)`.

| Query param | Server behaviour |
|---|---|
| `agentDescription` | Sanitised; kept only when `type=claude-subagent` (dropped silently for any other type). Staged on `upload_queue.agent_description`, then copied to `sessions.agent_description`. **Never a `400`** |
| `workflowPhase` | Same, into `upload_queue.workflow_phase` → `sessions.workflow_phase` |

**No overwrite with absent.** `LogsService.upsert` sets each column only when its new value is
non-null (the two columns independently, like `workflow_run_id`), so a later upload without meta
never clears a stored label. The same rule applies to the export/import path, which stores the
fields only for `agent-…` session ids.

**Read side.** `GET …/sessions/:id/logs` `subagents[]` and `GET …/logs/delta` `newSubagents[]` /
`subagentAppends[]` gain `agentDescription` / `workflowPhase` (`string | null`, additive). A changed
sub-agent with no new lines but non-null meta yields an append with `lines: []` (DD-15); an older
client already skips empty-line appends.

| Combination | Behaviour |
|---|---|
| Hook `< 2.31.0` → any server | No params; both columns stay `NULL`; views fall back to today's labels (prompt / agent id) |
| Hook `2.31.0` → server older than this change | Unknown query params are ignored; upload works as before |
| Hook `2.31.0` → server with this change | Stored per above; the client shows the description as the sub-agent label and the phase in the Agents table |
| `.meta.json` without `description` / `workflowPhase` (older Claude Code) | Params omitted; same as an older hook |

## `okfSnapshotId` / `okfSnapshotFull` / `unknownOkfSnapshotId` — OKF snapshot (hook `2.26.0`+)

The OKF usage tabs ([okf-usage.md](okf-usage.md); plan `docs/tasks/done/2026-10-27-okf-usage-tab/`,
DD-13–DD-22) add a second, independent snapshot loop beside the harness one, with the same shape:

- **Body.** On the current root session's own `artisyn` upload (the `getHarnessPrefix` gate;
  `send-logs-hook.js` `getOkfPrefix()`), the hook prepends an `okf-snapshot-ref` line always and a
  full `okf-snapshot` line when the id is not in `okf-state.json`. Since hook `3.1.0` a backlog
  session's re-uploaded `artisyn` body (e.g. a session whose own upload failed, picked up by a later
  run's full scan) carries the same lines and only the `okfSnapshotId` / `okfSnapshotFull` query
  pair — the server binds it only while that session's `okf_snapshot_id` is NULL; after the first
  upload that delivers the full line, the rest of the run sends the ref only. Never on
  `prompt-upload-hook.js`, never on sub-agent or `claude` uploads. Detection runs only here, at
  upload time. Shape and id: [algorithms/okf-snapshot.md](algorithms/okf-snapshot.md). Neither line
  carries a `timestamp`; `artisyn-extractor.ts` lists both as non-activity lines.
- **Query.** `okfSnapshotId=<64 hex>` with the ref, plus `okfSnapshotFull=1` when the full line is
  in the body (`upload-logs.js` appends both independently of `snapshotId` / `snapshotFull`).

| Query param | Server behaviour |
|---|---|
| `okfSnapshotId` | Validated against `^[0-9a-f]{64}$` (`OKF_SNAPSHOT_ID_RE`); invalid → **silently ignored, never a `400`** |
| `okfSnapshotFull=1` | With a valid id, sets `upload_queue.okf_snapshot_id` (an in-flight full body counts as known) and suppresses `unknownOkfSnapshotId` |

**`unknownOkfSnapshotId`** (response, additive, single-upload and chunk-complete responses only) =
the id when it is valid, the upload was ref-only, and `isOkfSnapshotKnown()`
(`server/src/logs/okf/okf-snapshot.ts`) finds neither an `okf_snapshots` row for (user, id) nor a
`pending` / `processing` / `partially_uploaded` queue row with it. The hook then removes the id
from `okf-state.json` (`forgetOkfSnapshot`) so the next upload resends the full body; after a
successful full upload it remembers the id (`rememberOkfSnapshot`, cap 20). The accepted purge race
of the harness loop (DD-21 above) applies unchanged: a swept row self-heals on the next upload.

**Binding.** Ingest stores a full body per owner (`ON CONFLICT DO NOTHING`; a body over 10 MB is
ignored) and binds the root `sessions.okf_snapshot_id` only while it is `NULL` — the first upload of
a session decides, never rebound.

**Config.** Hook `2.26.0` adds the top-level `okf` key (`{ "exclude": [globs] }`, see
[hook-installation.md](hook-installation.md)). An older hook ignores the key; a newer
`log-hub.json` with it is harmless to it.

| Combination | Behaviour |
|---|---|
| Hook `< 2.26.0` → any server | No OKF lines or params: `okf_snapshot_id` stays `NULL`. The server still extracts `session_okf_access` from the transcripts; the session OKF tab shows the "No KB snapshot" banner and `partial_data` |
| Hook `2.26.0` → server without OKF support | Unknown query params are ignored and the two line types are skipped like any unknown artisyn event; the upload returns `201` without `unknownOkfSnapshotId`, so the hook simply remembers the id after its full upload and sends refs from then on (no effect on such a server) |
| Hook `2.26.0` → server with OKF support | Full loop as above |
| OKF detection fails or exceeds `OKF_SNAPSHOT_MAX_FILES` on the hook | The upload goes out without OKF lines; an OKF failure never fails an upload |

## OKF snapshot metadata (hook `3.1.0`+)

Task `2026-11-19-okf-v03-support` (impl-plan DD-H1–DD-H7). Hook `3.1.0` adds OKF v0.3
front-matter metadata to the existing `okf-snapshot` line. It is not a route, query-param or
response change; `schemaVersion` stays `1` and `OKF_STATE_VERSION` (of `okf-state.json`) stays `1`.
Server side and the UI it feeds: [okf-usage.md](okf-usage.md) "OKF v0.3 metadata and article
rules"; hook rules and rows: [algorithms/okf-snapshot.md](algorithms/okf-snapshot.md).

- **Window.** `OKF_FRONT_MATTER_READ_BYTES` 512 → 8192: bundle detection (`okf_version:` before
  the closing `---`) and the metadata both read the first 8 KB, so an `index.md` with a long
  `description` before `okf_version` is now detected.
- **Bundle fields.** From the bundle-root `index.md`: `okfVersion`, `title`, `description`
  (strings, each only when present). `parseOkfFrontMatter(head)` takes top-level scalar keys only,
  strips one pair of quotes or an inline `# comment`, treats `''`, `null`, `~` and block scalars
  (`|`, `>`, …) as absent, caps values at 200 characters (`OKF_META_VALUE_MAX_CHARS`), first
  occurrence wins; an unclosed front-matter block yields no metadata.
- **File `meta`.** Every file of a bundle (its `index.md` included) gets
  `meta: { frontMatter, hasGenerated, hasTimestamp, type?, status?, superseded_by?, stale_after? }`
  — the three booleans always, a scalar key only when present — parsed from the same read that
  hashes the file.
- **Snapshot id.** `computeOkfSnapshotId` appends `okfVersion`, `title`, `description` to a
  bundle's canon and `meta` (keys in the fixed order `frontMatter, hasGenerated, hasTimestamp,
  type, status, superseded_by, stale_after`) to a file's canon **only when present**, so a
  snapshot without metadata keeps the id an older hook computes. Since `3.1.0` always sends file
  `meta`, the first run after the upgrade changes the id of every repo with a KB once, which costs
  **one full-snapshot resend** per user and repo; refs follow as before.
- **Hash cache.** `okf-state.json` entries become `[mtimeMs, size, sha256, meta]`. A hit needs
  matching mtime / size, a string hash and an object 4th element; a legacy 3-element entry is a
  miss (the file is re-read once) and its refill forces the cache rewrite. An older hook reads only
  elements 0–2, so a 4-element entry stays a hit for it after a downgrade.
- **Size guard.** If the snapshot with metadata serialises to more than
  `OKF_SNAPSHOT_META_BUDGET_BYTES` (8 MiB, below the server's 10 MB `OKF_SNAPSHOT_MAX_BYTES`), the
  hook strips every bundle field and file `meta`, recomputes the id and logs once
  `okf-snapshot: body with metadata is <n> bytes, over the <budget> budget — metadata dropped`.
  The upload then looks like an older hook's (no hints, no chips) instead of being rejected and
  resent forever.

| Combination | Behaviour |
|---|---|
| Hook `< 3.1.0` → any server | No metadata: the OKF tabs show no title, version chip, hints or deprecated / stale_after chips. Bundles whose `okf_version:` sits past byte 512 stay undetected |
| Hook `3.1.0` → server older than this change | The body is stored verbatim with the new fields; that server's `normaliseSnapshot` ignores them, so nothing changes in its UI. After a server upgrade the stored metadata shows on the next view, no re-upload |
| Hook `3.1.0` → server with this change | Metadata normalised (`normaliseSnapshot`, wrong types ignored, never a rejection) and shown per [okf-usage.md](okf-usage.md) |
| Snapshot over the 8 MiB metadata budget | Uploaded without metadata (logged once); same as an older hook |

## `okf-external-snapshot` — external OKF knowledge bases (hook `5.0.0`+)

Task `2026-12-11-okf-external-kb-bundles`. A new **additive artisyn line type**; no route, query
param or response change (owner decision 2026-12-12: no ref line, no
`unknownOkfExternalSnapshotIds` — the controller never inflates the body, so a synchronous answer
would have needed query params, and a metadata-only line of a few hundred KB is cheaper to resend
on change than a protocol). Server side and UI: [okf-usage.md](okf-usage.md) "External knowledge
bases"; hook rules: [algorithms/okf-snapshot.md](algorithms/okf-snapshot.md) "External KB roots".

- **Line.** `{ type: 'okf-external-snapshot', schemaVersion: 1, okfExternalSnapshotId, key,
  takenAt, omitted?, droppedRoots?, bundles }` — `key` the normalised absolute KB root, `bundles`
  in the `okf-snapshot` bundle shape with absolute `root`s (paths inside relative to each root),
  `omitted` `max-files` / `max-bundles` on a stub (`bundles: []`), `droppedRoots` on the last stub
  only. No `timestamp`. Id = sha256 of the canonical `[key, omitted, droppedRoots, bundles]`
  (`takenAt` excluded). Body ≤ `OKF_SNAPSHOT_MAX_BYTES` (10 MiB); with the DD-H5 8 MiB metadata
  guard as for the in-repo line.
- **When.** Appended to the root session's own `artisyn` upload (current session and backlog
  sessions alike), one line per external root whose id differs from the last one an upload of that
  session delivered — first sight and every content change; nothing otherwise. The id is recorded
  (`okf-state.json` → `external.sessions[<id>].roots[].lastSentId`) only after the upload
  succeeded. Never on sub-agent, `claude` or prompt uploads.
- **Caps.** `OKF_EXTERNAL_BUNDLES_MAX` = 10 full roots per session (first-detection order, never
  reordered); roots past it or over `OKF_SNAPSHOT_MAX_FILES` as stubs, at most
  `OKF_EXTERNAL_STUBS_MAX` = 50; roots past that only counted (`droppedRoots`). Server breakage
  guard: 200 bound keys per root session.
- **Config.** `okf.external` (boolean, default `true`) in `log-hub.json` / `log-hub.local.json`;
  `false` skips detection. An older hook ignores the key.
- **Binding.** Grow-only per (root session, key), latest upload wins per key; the replaced
  snapshot row is deleted in the same transaction when unreferenced. The in-repo
  `okfSnapshotId` loop is untouched.

| Combination | Behaviour |
|---|---|
| Hook `< 5.0.0` → any server | No external lines; reads of KBs outside the repository are not counted (as before) |
| Hook `5.0.0` → server older than this change | The line is an unknown artisyn type without `timestamp`: the session-span rule and every extractor skip it, the upload returns `201`. Accepted gap: the hook marks the id as sent, so after a server upgrade the root appears only when the KB changes or in the next session that reads it |
| Hook `5.0.0` → server with this change | Validated (an invalid line is skipped and logged, the upload succeeds), stored per owner, bound to the root session; a newly bound key rebuilds the tree's OKF access rows |
| Server accepted a line it could not bind (guard hit, skipped line) | Not resent while the KB is unchanged; the next session sends it again |
| `okf.external: false` | No detection, no lines — same as an older hook |
| Old zip → new server / new zip → old server | No external rows / lines skipped as an unknown line type |

## `contentSha256` — upload content integrity (hook `3.2.0`+)

Task `2026-11-23-session-logs-streaming` (impl-plan DD-24, DD-26). An optional query param on
`POST /api/v2/logs`.

- **Value.** sha256 hex (64 lowercase characters) of the WHOLE uncompressed body, hashed the way
  the server hashes the staged body: decoded as UTF-8 and re-encoded (`bodyContentSha256()` in
  `upload-logs.js`), so a stray invalid byte cannot make every upload of a file a mismatch.
- **Where.** On a single upload (plain or gzipped — the hash is of the uncompressed body) and on
  chunk 0 of a chunked upload; later chunks never send it. The server stores it in
  `upload_queue.content_sha256` and ignores a malformed value (never a `400`).
- **Server check.** When the reassembled / staged body's sha256 differs, the queue worker marks
  the row `failed` with `error_kind='server'`, `error_message='content-hash-mismatch'` and does not
  retry it; the hook learns about it through `failedUploads` below and re-sends the file.
- **Pending file.** Each `.claude-logs.pending` entry gains `sha256` (the same hash). A chunked
  upload resumes only via `canResumePending()`: same `sha256`, same `totalSize`, a chunk left to
  send; otherwise it restarts from chunk 0 under a new `uploadId`. A `3.1.x` entry has no `sha256`
  and is restarted once; an older hook ignores the extra field.

| Combination | Behaviour |
|---|---|
| Hook `< 3.2.0` → any server | No hash: a torn or changed body is ingested as received. A pending chunked upload resumes on equal size alone |
| Hook `3.2.0` → older server | The param is ignored; uploads behave as with an older hook |
| Hook `3.2.0` → server with this change | Mismatching bodies fail server-side and are re-sent via `failedUploads` |

## `uploadFeedback` / `failedUploads` / `sessionDeleted` — upload feedback (hook `3.2.0`+)

Task `2026-11-23-session-logs-streaming` (impl-plan DD-25, DD-26, DD-27). Hook `3.2.0` sends
`uploadFeedback=1` on every `POST /api/v2/logs` request (every chunk included). Only then does the
server add two optional fields to the single-upload and chunk-complete `201` answers (and to the
deleted-session answer):

- `failedUploads: {sessionId: string, type: string}[]` — at most `FAILED_UPLOADS_MAX` (20) of the
  caller's `failed` uploads with `error_kind='server'` that were not reported yet; the server flags
  them delivered in the same statement, so each failure is reported once. A `refused` upload (a good
  file this server cannot process now) is never listed, and an `upload-full` request waits while
  the same session and type has one; the uploader reads about it in `warnings`.
- `sessionDeleted: true` — the session (or an ancestor) is deleted on the server; the answer is
  `201 {complete: true}` with nothing staged.

Hook side:

- `uploadFile()` reads up to `UPLOAD_RESPONSE_READ_CAP` (64 KiB, was 2000 bytes) of a `201` body and
  parses both fields fail-open (`parseUploadFeedback()`: a malformed entry is dropped on its own).
  `uploadFileChunked()` collects `failedUploads` from every chunk response it got, on success and on
  failure, and takes `sessionDeleted` from the completing response.
- Each `failedUploads` entry maps to every manifest key whose namespace equals `type` and whose last
  segment without `.jsonl` equals `sessionId` (`tool-calls/<sessionId>` for `tool-calls`;
  `failedUploadManifestKeys()` in `upload-skip.js`). Those keys are deleted from BOTH manifests
  (`.claude-logs.sent`, `.claude-logs.sent.v2`), so the file is re-sent — later in the same `Stop`
  scan when it is still ahead, otherwise on the next one. The key of the upload that carried the
  feedback is kept: it just went through with the current bytes. The `Stop` scan edits its
  in-memory manifests; the prompt upload, the `SessionEnd` flush and the OTEL sweep rewrite the
  files under `.upload.lock`. A `server reported failed uploads — will re-send: <keys>` line goes to
  `hook.log`.
- `sessionDeleted` is logged as `<manifestKey>: session deleted on the server — upload ignored, not
  retried`; the upload counts as successful, so an unchanged file is not sent again.

| Combination | Behaviour |
|---|---|
| Hook `< 3.2.0` → any server | No feedback: a server-side failure shows only as the next upload's `warnings` (`broken-upload-file`); the file is re-sent only when it changes. Uploads for a deleted session get the same `201` and are dropped server-side |
| Hook `3.2.0` → older server | The param is ignored and the fields are absent; nothing changes |
| Hook `3.2.0` → server with this change | Failed uploads are re-sent automatically; deleted sessions are logged once per upload |

## `POST /api/v2/logs/append` — append uploads (hook `3.3.0`+)

Task `2026-11-24-traffic-optimization` (impl-plan DD-1, DD-2, DD-16 to DD-19). A `claude` /
`claude-subagent` transcript only grows, so hook `3.3.0` sends only its new complete lines, with
the 0-based record index they start at. Server side: [upload-queue.md](upload-queue.md)
§ "Append rows"; hook side: [hook-system-overview.md](hook-system-overview.md) § "Append path".

- **Route.** `LogsV2Controller.postLogsAppend`, `ApiKeyAuthGuard`, `@HttpCode(201)`. Query: the
  params of a non-chunked `POST /api/v2/logs` (`sessionId`, `type`, `parentSessionId`,
  `workflowRunId`, `agentDescription`, `workflowPhase`, `snapshotId` / `snapshotFull`,
  `okfSnapshotId` / `okfSnapshotFull`, `contentSha256` of the delta, `uploadFeedback`) plus the
  required `startLine`; no chunk params. The hook sends no snapshot params here. Body: NDJSON,
  optionally gzip- or zstd-compressed — the route is in `LOG_INGEST_ROUTES` (`server/src/common/body-limits.ts`),
  so it gets the logs body limit, the raw-body parser, the encoding middleware and the synchronous body checks (staged as received).
- **Checks, in order** (all `400`):
  1. `Missing sessionId query parameter` / `Missing type query parameter` (as `POST /api/v2/logs`);
  2. `Append is supported only for claude and claude-subagent logs`;
  3. `Missing startLine query parameter`;
  4. `startLine must be a non-negative integer` (anything but `^\d{1,9}$`);
  5. `Request body must not be empty` (as `POST /api/v2/logs`).

  The new texts of steps 2–4 sit next to the existing ones in the hook's `V2_VALIDATION_MESSAGES`
  (`upload-logs.js`), so such a `400` never latches the hook's `gzipUnsupported` flag.
- **Answers.** The same as a single `POST /api/v2/logs` upload: `201 { warnings, failedUploads?,
  unknownSnapshotId?, unknownOkfSnapshotId? }`; a foreign session `201 { warnings }`; a deleted
  session the deleted-session answer. A delta that does not continue the stored log is **never**
  a synchronous status: the queue worker fails it as `upload-full`, it is reported once in
  `failedUploads` (no `warnings` entry) and the hook re-sends the whole file.
- **Old server.** The route does not exist, so Nest answers `404`. A pre-append server parses the
  body of an unknown route with its global text parser (`GLOBAL_BODY_LIMIT`, 512,000 bytes) before
  routing, so a bigger body would get `413` instead. The hook therefore caps a delta at
  `APPEND_MAX_PLAIN_BYTES` = 512,000 bytes uncompressed (and its wire body at `CHUNK_SIZE_BYTES`;
  a bigger one takes the full path, reason `over-budget`) and treats both `404` and `413` from this
  route as "route missing": it writes `<telemetryDir>/append-off.json` (`{ "<serverUrl>":
  <untilEpochMs> }`, 1 h), logs `append route not available on <origin> (HTTP <code>) — append
  uploads off for 1 h` and does the full upload.

| Combination | Behaviour |
|---|---|
| Hook `< 3.3.0` → any server | Whole-file uploads only, as before |
| Hook `3.3.0` → older server | One `404` / `413` per server per hour, each followed by the full upload; nothing is lost |
| Hook `3.3.0` → server with this change | Deltas for transcripts; any doubt (no state, changed prefix, shorter file, pending chunked upload, error, `failedUploads` naming the file) falls back to the full upload |

## `GET /api/v2/tool-monitoring/config` and the `tool-calls` log kind — CLI tool wrapper (hook `2.27.0`+)

The Tools/MCP tab ([tool-monitoring.md](tool-monitoring.md); plan
`docs/tasks/done/2026-06-19-mcp-invocation-log-tab/`, DD-3, DD-5, DD-6, DD-16) adds one hook-facing
route and one upload log kind. Both are purely additive: no existing route, query param or line type
changes.

**Config route.** `GET /api/v2/tool-monitoring/config?repoUrl=<remote>` (`ApiKeyAuthGuard`,
`tool-monitoring-hook.controller.ts`). `repoUrl` is normalised with `normalizeRepoUrl` like every other
`repoUrl`-taking hook route; a missing one is a `400`, a missing or bad key a `401`. The answer is the
key's user's merged personal ∪ team list (DD-2):

```json
{ "schemaVersion": 1, "paused": false, "tools": [{ "name": "find", "capture": "full" }] }
```

An unknown repository answers `{ "schemaVersion": 1, "paused": false, "tools": [] }`, never a 404.

- **Versioning rule (FR-6).** The hook acts only on the `schemaVersion: 1` fields and ignores unknown
  fields, so a later server adds fields **without** bumping the version. The version is bumped only
  for a breaking change; a hook that sees an unknown version reads the answer as "no config".
- **Hook side** (`tool-wrap-config.js` `fetchToolWrapConfig`): fetched synchronously at
  `SessionStart` with `toolWrapConfigTimeoutMs` (default 2000) and refreshed on `UserPromptSubmit`
  at most once a minute with that timeout capped at 1000 ms (`PROMPT_CONFIG_REFRESH_TIMEOUT_MS`) (`claimThrottleSlot(cwd, 'tool-wrap-config.json', 60000)`). A non-200 answer,
  a timeout or a bad body reads as "no config": the hook keeps `<workDir>/tool-wrap/config-cache.json`
  and, without a cache, wraps nothing.

**`tool-calls` log kind.** `POST /api/v2/logs?type=tool-calls&sessionId=<root session id>` with an
NDJSON body assembled by `tool-wrap-records.js` (upload, chunking, gzip and the `.claude-logs.sent`
manifest are the ordinary ones; the manifest key is `tool-calls/<sessionId>`). The server keeps one
log per `(session_id, log_type)`, so every upload re-sends the session's whole cumulative set
(capped at 50 MB: past the cap the oldest calls lose their text, `textDropped: true`, and keep their
meta). Line types (DD-6; the server parses tolerantly in `tool-calls-log.ts` and ignores unknown
fields and unknown line types):

| Line | Fields |
|---|---|
| `tool_call` | `type`, `schema: 1`, `callId`, `sessionId`, `tool`, `args[]`, `real`, `cwd`, `shell` (`bash`/`powershell`), `startedAt`, `endedAt`/`exitCode`/`durationMs` (null = killed), `bytes {stdin, stdout, stderr}`, `consumerClosed`, `truncated`, `capture` (`full`/`meta`), `stdin?`/`stdout?`/`stderr?`, `encoding` (`utf8`/`base64`), `textDropped?` |
| `tool_wrap_status` | `type`, `schema: 1`, `hookVersion`, `os`, `preflight {ok, reason, shells {bash, powershell}}`, `breaker {global, tools[]}`, `at` |

On ingest a `tool-calls` upload (like `claude` / `claude-subagent`) only marks the session tree stale
(`sessions.tool_usage_version = NULL`, `logs.service.ts` Step 3d); the background drain rebuilds the
tree's `session_tool_usage` rows and merges the status line into `repositories.tool_wrap_status`.

**PreToolUse.** Hook `2.27.0` also registers `PreToolUse` (matcher `PowerShell`,
`tool-wrap-powershell.js`). It answers only with `hookSpecificOutput.updatedInput` (or nothing) and
never with a permission decision — no server contract is involved.

| Combination | Behaviour |
|---|---|
| Hook `< 2.27.0` → any server | Never calls the config route and uploads no `tool-calls` log. The tab still shows every MCP call and transcript-only CLI calls (hint `no_wrapper`); a configured tool shows the hint `hook_too_old` while the owners' `repositories.tool_wrap_status` is `NULL` |
| Hook `2.27.0` → server without the route (`404`) | "No config": the cached list is used when one exists (e.g. a downgraded server), else nothing is wrapped and no `tool-calls` log is produced |
| Hook `2.27.0` with a cache → server unreachable / timeout | The cached list is used (fail open); the session is never delayed beyond `toolWrapConfigTimeoutMs` |
| `tool-calls` upload → server without Tools/MCP support | `type=tool-calls` is an unknown kind: stored as an inert generic `logs` row (`logs-v2.controller.ts`), nothing reads it. When that server is upgraded, migration `0076` leaves every session's `tool_usage_version` `NULL`, so the drain rebuilds every tree and picks the stored rows up |
| Hook `2.27.0` → server with Tools/MCP support | Full loop as above |
| Config answer with `schemaVersion` ≠ 1 | Read as "no config", like a non-200: the cached schema-1 list is used when one exists, else nothing is wrapped |


## Harness snapshot `gitStatus` and `org-synced` skills (hook `2.28.0`+)

Hook `2.28.0` (task `2026-10-29-sysctx-anatomy-tab`, DD 17–20) adds two things to the existing
`harness-snapshot` line. Neither is a route, query-param or response change, and `schemaVersion`
stays `1`:

- **`gitStatus`** — an optional `'tracked' | 'untracked' | 'ignored' | 'outside-repo'` on each
  `skills[]`, `agents[]` and `systemContext.files[]` entry (`harness-git-status.js`, at most two
  git processes per hook run). It is absent when git gave no answer (not a repository, git missing,
  timeout). `computeSnapshotId` appends it to an entry's tuple only when it is set, so a snapshot
  without it keeps the id an older hook computed; the first `2.28.0` run in a repository changes the
  id once, which costs one full-snapshot resend per user.
- **`org-synced` skills** — `skill-catalog.js` also scans
  `~/.claude/skills/synced/<org>/<skill>/SKILL.md` and emits a `skills[]` entry with
  `source: 'org-synced'`, the bare name, an **empty `body`** (metadata only) and the path
  `~/.claude/skills/synced/<org>/<skill>/SKILL.md` with the org folder masked as the literal
  `<org>`. A name that collides with a project or user skill is skipped.

| Combination | Behaviour |
|---|---|
| Hook `< 2.28.0` → any server | No `gitStatus` and no org-synced entries; the System context anatomy tab shows git as `unknown` / `outside repo` and the "Git status needs hook 2.28.0 or newer" banner |
| Hook `2.28.0` → server older than this change | The snapshot body is stored verbatim, so the fields are kept and later shown once the client is upgraded. **Accepted caveat:** such a server's `extractHarnessSkillInventory` does not skip `org-synced` entries, so each org-synced skill becomes a `source: null` harness element and shows as a never-used row in Harness usage until the server is upgraded |
| Hook `2.28.0` → server with this change | `extractHarnessSkillInventory` skips `org-synced` entries (usage is counted under the listing's `<prefix>:<name>`, which never matches the bare snapshot name), so Harness usage is as before; the anatomy tab shows git status and org-synced sources |

## `POST /api/v2/otel-realtime` — realtime OTEL channel (hook `2.29.0`+)

Task `2026-10-30-otel-tabs-traces` (DD-13, DD-14, DD-17). Besides writing its chunk files exactly as
before, the hook `2.29.0` OTEL receiver sends the same `logs` and `spans` lines (never
`metrics`) about every 5 s per running session:

- Body `{ sessionId, hookVersion, receiverId, batchSeq, droppedLines, lines }`, gzipped when over
  8 KiB, `ApiKeyAuthGuard`, the shared `HOOK_API_BODY_LIMIT` (it is in `HOOK_API_ROUTES`).
- `200 { accepted: { calls, spans }, cursor, minIntervalMs }`; the hook never sends more often than
  `minIntervalMs` (env `OTEL_REALTIME_MIN_INTERVAL_MS`, default and floor 5000).
- `200 { …, ignored: 'deleted' }` for a soft-deleted session (nothing written); `400` for a
  malformed body or more than 5000 lines; `409` when the session belongs to another user.
- `batchSeq` ≤ the last one stored for the same `receiverId` is a replay (idempotent upserts, no
  gap); a skipped `batchSeq` or `droppedLines > 0` marks a gap that the regular chunk upload fills.
- Realtime-only sessions get an owner too: `findSessionOwnerId` falls back to
  `otel_session_state.user_id`, so the upload path also rejects a second user writing into them.

| Combination | Behaviour |
|---|---|
| Hook `< 2.29.0` → any server | Never calls the route; OTEL arrives by chunk only and the OTEL tabs show the "update the hook" slow-updates banner |
| Hook `2.29.0` → server without the route | `404`: realtime is disabled for 1 h with one `receiver.log` line, no retries; chunk uploads are unchanged (the server ignores the `spans` lines and the `hookVersion` field) |
| Hook `2.29.0` → server with the route | Full loop: realtime rows are confirmed (or gaps filled) when the chunk is projected |

## v1 retirement (done, open-source readiness)

The two-route split was scaffolding for a safe rollout. It was retired in the open-source readiness
task:

- `LogsController.postLogs` and its private `stripNullChars` copy were deleted. The queue worker
  parses with `server/src/logs/ndjson-parser.ts`, and `LogsService.upsert()` stays because the
  worker calls it.
- `api/v1/logs` was dropped from `LOG_INGEST_ROUTES`, which `AppModule` (gzip sniffer, global-parser
  exclusion) and `LogsModule` (log body parsers) both read. `POST /api/v1/logs` now returns `404`.
- `LogsController` keeps `POST /api/v1/log-echo` (API-key check, called by
  `artisyn-hooks-installer/src/install.ts`).
- Tests upload through `POST /api/v2/logs`: Playwright seeding
  via `tests/e2e/helpers/seed.ts` + `waitForUploadQueueDrained()` (`tests/e2e/helpers/db.ts`), and the
  perf harness (`server/perf-tests/`) via v2 scenarios.
- The changelog's `Open-source readiness` entry tells operators that hooks older than `1.7.0` stop
  uploading and must be upgraded.

## Hook-side behaviour history

What changed on the hook side by version, for reasoning about an old hook still installed on a
user's machine. Only facts not already covered by the sections above; current behaviour is in
[hook-system-overview.md](hook-system-overview.md).

| Hook version | Change | What an older hook does |
|---|---|---|
| `1.4.0` | `hook-status` line on the current session's artisyn upload (Hook State panel) | Sends none; the panel shows no state for that repo |
| `1.5.0` / `1.6.0` | Sub-agent `parentSessionId` from `<agent-id>.meta.json` (any depth) / `workflowRunId` for workflow agents | Every sub-agent is linked to the main session; no workflow linkage |
| `1.8.0` | Background upload on `UserPromptSubmit`; shared `.upload.lock` | Uploads only on `Stop` |
| `2.6.0` | Windows detached launch no longer goes through a self-deleting VBScript run by `wscript.exe` (flagged by EDR) | Hooks `≤ 2.5.1` pass receiver / prompt-upload parameters as env only, which is why current launchers still send every parameter as both argv and env |
| `2.6.1` | `CHUNK_SIZE_BYTES` lowered from 10 MB (see "Known limitation" above) | Large single requests can be cut by a reverse-proxy cap |
| `2.8.0` | `SessionEnd` scoped flush; lock waiting with per-event budgets; gzip transport; `.claude-logs.pending` became whole-file JSON v2 with `nextChunkIndex` = next chunk *to send* (was last acked); one `hook.log` line per run incl. early exits | A session ending while another session's `Stop` holds the lock strands its last delta (and can be invisible: no `prompt_start` → `first_prompt = NULL`); a v1 pending file is dropped by new hooks, never mis-parsed |
| `2.11.0` | `ARTISYN_PROC_*` process markers and `killProcessTree()`; batched manifest writes | Orphaned MCP servers / `claude -p` processes on Windows; manifest cost grows with history |
| `2.12.0` / `2.13.0` | Artisyn telemetry suppressed under `ARTISYN_HOOK_SERVICE`; from `2.13.0` not even the `hook_service` marker line is written | Older hooks upload the evaluation sessions; the server keeps its `logs.body @> '[{"event":"hook_service"}]'` check to hide them |
| `2.13.0` | `claude-otel` chunks deleted after upload; manifest pruning | Chunks linger until `otelRetentionDays`; new hooks reclaim them via the skip branch |
| `2.14.0` | Current session's `claude` / `claude-subagent` files uploaded first | Post-turn analysis may run before the transcript reached the server |
| `2.17.4` | Per-append `<session_id>.jsonl.lock` | Torn lines on WSL `/mnt/<drive>` and network shares |
| `2.18.1` | `$CLAUDE_CONFIG_DIR` honoured (`claude-config-dir.js`) | Always reads `~/.claude`: a user with `CLAUDE_CONFIG_DIR` gets no `claude` / `claude-subagent` uploads |
| `2.19.0` | `PreToolUse` guardrail (`guardrail-hook.js`) removed; upgrade deletes the script | Leftover `guardrail*` config keys are kept on purpose: an older hook would fall back to guardrail-on defaults without them |
| `2.23.0` | `ARTISYN_PROJECT_ROOT` override | Root always from `--git-common-dir` |
| `2.24.1` | `scripts/package.json` `{"type":"commonjs"}` | In a repo whose root `package.json` is `"type": "module"` every hook dies with `require is not defined` and nothing is recorded |
| `2.24.2` | `--self-check` on every entry script (installer load check) | The installer cannot verify the install loads |
| `2.27.0` | `PreToolUse` entry again, but only the PowerShell tool wrapper (`tool-wrap-powershell.js`), never a permission decision | No CLI tool capture |
| `2.31.0` | Sub-agent `.meta.json` `description` / `workflowPhase` sent as `agentDescription` / `workflowPhase` on `claude-subagent` uploads (`readAgentMeta`) | Sends neither; the sub-agent is labelled by its prompt or agent id and the Agents table has no Phase column |
| `2.32.2` | PowerShell tool wrapper rewrites a command only when `PreToolUse` `permission_mode === 'bypassPermissions'` (missing field = no wrap); skipped calls logged once per session; native stderr text from `Exception.Message` (an empty native stderr line stays empty) — GH-149 | Wraps in every mode: on Claude Code ≥ 2.1.311, outside bypass a PowerShell call of a monitored tool prompts or is denied even under a matching allow rule; on Windows the server shows `hook_too_old` for it. An empty native stderr line is captured as the type name |
| `3.0.0` | `Stop` and `SessionEnd` hand their upload to the shared receiver as a job (`~/.artisyn/upload/queue/`) when its heartbeat is fresh; the receiver is the single uploader per OS user, runs each job with the job's own repo's `send-logs-hook.js --run-job`, retries with backoff and parks given-up jobs in `failed/` (`upload-jobs-failed` recommendation); `LOCK_WAIT_SESSION_END_MS` 20 s → 800 ms with a job on a busy lock; a fallback `Stop` takes over stuck jobs; the shared receiver starts regardless of `otelEnabled` and stays up queue-only on a port conflict; 3 s connect timeout and one `aborted: server unreachable` stop per run; `SessionStart` Node.js warning (`node-version-check.js`, merged `systemMessage`); `hook-status` gains `nodeVersion` and `uploadQueue` ([upload-job-queue.md](upload-job-queue.md)). Log Hub `1.5.0` ships it; no server API change | Uploads in process on every `Stop` / `SessionEnd`; a `SessionEnd` waits up to 20 s for a busy lock; with no connection every file pays its own timeout; no receiver when `otelEnabled: false`; never touches the queue, but shares `.upload.lock` with `3.0.0` jobs, so the two never upload one repo at once |
| `3.1.0` | OKF front-matter window 512 → 8192 bytes; `okf-snapshot` gains bundle `okfVersion` / `title` / `description` and file `meta`; `okf-state.json` hash-cache entries gain a 4th element (`meta`); 8 MiB metadata size guard (see "OKF snapshot metadata"); a backlog session's `artisyn` re-upload carries the OKF lines too | A backlog session re-uploaded by a later run stays without an OKF snapshot; an `index.md` with `okf_version:` past byte 512 is not detected as a bundle; no metadata, so the OKF tabs show no titles, hints or deprecated / stale_after chips; reads only elements 0–2 of a 4-element cache entry, so a downgrade keeps its cache hits |
| `3.2.0` | Manifest v2 `.claude-logs.sent.v2` (size, pre-read mtime, params hash, `tool-calls` fingerprint) next to the unchanged `.claude-logs.sent`, skip rule `decideUploadSkip` ([algorithms/hook-upload-skip.md](algorithms/hook-upload-skip.md)); the prompt upload and the `SessionEnd` flush record the current session's own `claude` transcript; `contentSha256` on single uploads / chunk 0 and `sha256` in `.claude-logs.pending` (resume only on an equal hash); `uploadFeedback=1` on every request, `failedUploads` re-sent, `sessionDeleted` logged (see the two sections above); 201 read cap 2000 bytes → 64 KiB | Skips a file on equal size alone, so a same-length rewrite or a late `.meta.json` change is never re-sent; the next `Stop` re-sends the transcript the prompt upload already sent; resumes a pending chunked upload on equal size; a server-side ingest failure is re-sent only when the file changes; reads only `.claude-logs.sent` and writes it as before, so it coexists with `3.2.0` (the v2 entries it does not refresh are re-adopted or re-sent once) |
| `3.3.0` | Append uploads of `claude` / `claude-subagent` files (`append-upload.js`, `POST /api/v2/logs/append`); v2 manifest entries gain optional `appendBytes` / `appendLines` / `appendSha256`; `append-off.json` 1 h cooldown per server after a `404` / `413`; `sanitizeNdjson()` returns `records`; `recordScopedClaudeUpload()` takes an optional append state; `uploadFile()` an optional `appendStartLine` (see the section above) | Sends the whole transcript every time it grows. Reads a v2 manifest written by `3.3.0` (its `readManifestV2` ignores unknown fields) and writes entries without the append fields, after which `3.3.0` does one full upload of that file and re-learns the state |
| `4.0.0` | Per-user state bootstrap (`user-state-bootstrap.js`, `user-otel-settings.js`): the first `SessionStart` in a home creates `port.json`, `token`, the repo's `repos.json` entry, `bin/` (never downgraded) and, when no OTEL connection is configured, the user OTEL keys with `forward.json` `mode:'none'`; the session runs shared at once. A new repo-local key `otelPortPin`; a new lock `~/.artisyn/otel/.bootstrap.lock`. The 4.0.0 installer writes the home only by running the bootstrap CLI (`--installer`). No server API change (see "Why old hooks keep working") | Needs an installer run per home for shared mode: without `port.json` it runs the per-project receiver with one `warn`; reads the state a 4.0.0 hook wrote unchanged; an older installer may rewrite `bin/` with an older copy, which the next 4.0.0 session upgrades |
| `4.1.0` | The shared receiver keeps no API key: the register body's `realtime` carries `keyPath` (the installed root's `log-hub.local.json`) instead of `apiKey`, the receiver reads the key from that file and persists `registry.json` entries with `apiKey: ""` + `keyPath` + `keySource` (old-format entries rewritten at the next flush); the self-bootstrap merges `Read(~/.artisyn/otel/registry.json)` and `Read(//<keyPath>)` into `permissions.deny` of `.claude/settings.local.json` (installed root and a subdirectory / linked-worktree launch dir; uninstall removes them from the root's file); `SessionStart` and the `UserPromptSubmit` re-arm replace an older shared receiver (authenticated shutdown, own copy spawned, hello awaited up to 90 s, per-user throttle and back-off in `~/.artisyn/otel/receiver-replace.json`), the installer does the same at install; `SessionStart` / `UserPromptSubmit` hook entries carry `"timeout": 120`. Register contract stays 1; no server API change | Sends `realtime.apiKey`: a `4.1.0` receiver keeps it in memory only and later reads it from the derived `<gitRoot>/.artisyn/config/log-hub.local.json`; a `4.0.x` receiver drops a `4.1.0` hook's `keyPath` (no realtime for that repo until replaced) and still writes keys into `registry.json` until replaced. Never stops a shared receiver, so it cannot fight a `4.1.0` hook; writes no deny rules |
| `4.1.1` | WAF-aware sends (otel-loss-waf-heal, GH-229): every send to a non-loopback server is compressed whatever its size (zstd level 3 when the server's `X-LogHub-Accept-Encoding` lists it and the Node has `zlib.zstdCompressSync`, else gzip; loopback stays plain); a non-2xx answer is a Log Hub error only when its body is JSON with a numeric `statusCode` (`isLogHubError`), anything else is an intermediary; an intermediary 400 / 401 / 403 / 415 (upload) or 400 / 401 / 403 / 404 (realtime), a 415 or a `Malformed <enc> request body` 400 is answered by one resend of the same body in the next untried encoding of the ladder zstd → gzip → plain (plain → gzip when plain went first, never stopped by `gzipUnsupported`); a realtime batch refused by an intermediary in every encoding is dropped and counted (10 in a row disable the channel, reason `blocked by an intermediary`); an OTEL chunk refused that way is recorded in `<otelDir>/otel-blocked.json` and retried with a 1 h → 24 h backoff (at most 20 per run, kept from the prune, 1 GB / 90-day guard, recommendation `otel-chunks-blocked`); new local files `<telemetryDir>/server-encodings.json` (24 h) and a zstd ratio in `gzip-stat.json`; a `.pending-uploads` record with zstd slices stores `sha256z`. No new server route | Sends gzip only above its 8 KB / 16 KB gates (plain below them); reads a non-JSON 403 as a server refusal (realtime off for 1 h on a WAF page); retries a WAF-blocked chunk on every run; ignores the advertisement header and the new files; never resumes a `sha256z` record, so it restarts that upload |
| `4.3.0` | Session anchor (`resolveSessionCwd`, `hook-guards.js`, GH-236): every entry point (`telemetry-hook.js`, `lifecycle-hook.js`, `send-logs-hook.js` Stop / SessionEnd, `post-turn-analysis-hook.js`, `tool-wrap-powershell.js`) replaces the payload `cwd` by the launch dir when the session left its launch repo, so a session that `cd`s into a **sibling repo** keeps registering, queueing and uploading under the launch repo (register `gitRoot` / `repoKey`, job `cwd` / `gitRoot`, `hook.log` and state, transcript slug, `prompt_start.git`, SessionStart `git`, post-turn analysis, tool-monitoring config) and creates no `.artisyn/` in the sibling; a session that `cd`s into a **nested clone or submodule** inside the launch repo now reports the outer launch repo; a session staying in the repo or its linked worktree sends byte-identical values. A launch dir outside any git checkout (and outside `ARTISYN_PROJECT_ROOT`) makes every entry point a **silent no-op**: no `hook.log`, no `.artisyn/`, no uploads, no receiver, no bootstrap. `hook.log`: one `warn` `session moved out of launch repo: launchRepo=… cwdGitRoot=… CLAUDE_PROJECT_DIR=… — anchored to …` per session per cwd root (key `session-moved:<root>` in `otel-session-warnings.json`); `queued:` gains `gitRoot=` / `uploader=`; the non-200 register warning appends `gitRoot=` / `uploader=`. No payload shape, receiver or server change | Anchors config at the install root but the per-session values at the payload `cwd`'s git root: in a sibling repo every register and `Stop` job is refused as `uploader-not-allowed` (jobs parked in `failed/`), `hook.log` and state land in the sibling's `.artisyn/`, and the session is linked to both repositories; a nested checkout is reported as itself; a non-git launch is uploaded as `git: null` + `cwd` (a local-path repository) |
| `4.3.1` | `hook.log` diagnostics for "one session, two repositories" (`logSessionContext`, `hook-guards.js`): `lifecycle-hook.js` writes a `session context:` line on every `SessionStart` (with `source=`), `telemetry-hook.js` one per session per new repo identity (key `repo-context:<repo>` in `otel-session-warnings.json`); the line carries `repo=` / `root=` / `worktreeRoot=` / `branch=` as sent, payload and anchored cwd, `moved=`, `cwdGitRoot=`, `launchDir=`, `installRoot=`, `CLAUDE_PROJECT_DIR`, `ARTISYN_PROJECT_ROOT`, process cwd, script dir and log dir; a second identity in the same session is a `warn` `session repo identity CHANGED (earlier: …)`. Local log only — no payload, receiver or server change | No line showed where a session started or which repo identity it reported unless it moved out of its launch repo |
| `5.0.0` | **Bundled build**: the plugin's `scripts/` holds one self-contained, non-minified CommonJS bundle per directly started script (esbuild, `target: node22`; `hook/scripts/build.js`), `wasm/` (`web-tree-sitter`, `tree-sitter-bash`, `tree-sitter-powershell`), `version.json` and `package.json`, instead of 54 source modules (tarball ~809 KiB vs ~377 KiB); `hooks.json` commands unchanged; tree-sitter loads lazily in the upload path only (`shell-parsers.js`, `--no-wasm-tier-up` / `--no-wasm-dynamic-tiering`). The hand-kept copies are replaced by `@loghub/binary-stub`, `@loghub/tool-monitor`, `@loghub/pricing` (byte-identical output) and the OKF path extraction comes from `@loghub/okf-access`. **External OKF KBs**: `okf-external.js` detects KB roots outside the session repository and sends `okf-external-snapshot` lines (see the section above); `okf-state.json` gains `external` (`OKF_STATE_VERSION` stays 1) and per-root hash caches under `.artisyn/ai_work_dir/okf-external-cache/`; config key `okf.external`. `install` / `upgrade` require Node.js ≥ 22 (exit 1 with the upgrade message), and an upgrade from 4.x replaces the plugin's `scripts/` content so no 4.x module stays next to a bundle | Ships plain source modules; sends no external lines, so KB reads outside the repository stay uncounted; ignores `okf.external` and the `external` state section (an older hook's `readState` keeps unknown keys, so a downgrade keeps them) |
| `5.1.0` | **Outbound proxy** (`proxy-agent.js`): uploads, the realtime and forward sends of the OTEL receiver, the tool-wrap config fetch and the post-turn worker's calls honour `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` (and lowercase) through Node's built-in `http(s).Agent({ proxyEnv })` (CONNECT for `https:`); a loopback target always goes direct; an upload error names the proxy as `via=<host:port>` (never its credentials); a Node.js without built-in proxy support ignores it and connects directly. **Per-tool-call speed**: `resolveRootFromCommonDir` (`git-context.js`) memoises `git rev-parse --git-common-dir` per process and cwd for 10 s — `lifecycle-hook.js` spawned it six times per event (~250 → ~90 ms per tool call on Windows, `docs/pocs/2026-12-12-2031-hook-compile-cache/`). **Frontmatter** of skills / agents read with `js-yaml` plus the old line reader as fallback (CRLF files, `---` rules in a body, block scalars — [algorithms/harness-snapshot.md](algorithms/harness-snapshot.md)); first third-party JS in the bundles, its licence in `wasm/js-yaml.LICENSE`. `log-hub.json` / `log-hub.local.json` with a UTF-8 BOM are read (hook, receiver, installer) | Connects directly whatever the proxy variables say (an upload through a mandatory proxy fails); spawns the repeated `git` calls; reads frontmatter with the line regex only (a CRLF skill loses its description, a `harness-snapshot` id may differ once after the upgrade); a config file with a BOM is "not valid JSON" and its keys fall back to defaults |
| `5.2.0` | **Minified thin entries + `core.js`** (GH-251): every directly started script is a minified thin file with only its own source; the shared modules live in one minified `scripts/core.js` (each evaluated lazily). Each thin entry turns on Node's compile cache in `~/.artisyn/compile-cache/` (per user; `NODE_DISABLE_COMPILE_CACHE` / `NODE_COMPILE_CACHE` respected), loads `./core.js` and checks it reports the entry's own hook version; missing or mismatched → fail open (exit 0, no output; `tool-wrap-tee.js` pipes stdin to stdout unchanged; a mismatch writes one `hook.log` line). The receiver `bin/` set becomes `core.js` → `otel-receiver.js`, `otel-ensure-receiver.js` → `version.json`, and a `bin/` without `core.js` is incomplete (upgraded as a set, never downgraded). The plugin ships `README.md` (audit section filled at pack time), `INSTALL_HOOK.md`, `HOW_HOOK_WORKS.md`; shipped `.js` keep their `//# sourceMappingURL=` line, the maps ship only as the release asset `log-hub-hook-<v>-sourcemaps.zip`. The installer adds `core.js` to `RECEIVER_BIN_FILES` and its uninstall removes the compile cache. Shipped JS 2 425 583 B → 597 947 B, tarball 911 477 B → ~634 000 B; start-up within noise of `5.1.0`. No server API change; `hooks.json` and entry names unchanged | Ships self-contained, unminified bundles (`5.0.0`/`5.1.0`) or source modules (4.x) and never requires `core.js`; writes no compile cache. Its `bin/` (no `core.js`) counts as incomplete for a `5.2.0` hook and is replaced as a set; it never overwrites a newer `5.2.0` set, but may leave its own older standalone receiver next to a newer `bin/core.js`, which that receiver never loads (harmless). An older installer installs the `5.2.0` tarball unchanged (extracts every file, keeps `core.js` because it is in the archive) and its uninstall leaves `bin/core.js` and `~/.artisyn/compile-cache/` behind (harmless) |
| `5.2.1` | **IPv6-literal `serverUrl` on Linux / macOS** (GH-253, GH-216): uploads (`upload-logs.js`), the post-turn worker's calls and the tool-wrap config fetch pass `http(s).request` the host without the IPv6 brackets (`requestHostname`, `proxy-agent.js`): `http://[fd00::10]:3000` dials `fd00::10`. Before, glibc / macOS `getaddrinfo` answered `ENOTFOUND [fd00::10]` (Windows resolved the bracketed form, so it worked there). The OTEL receiver's sends already stripped them. No server API change | Fails every upload to an IPv6-literal `serverUrl` from Linux / macOS with `ENOTFOUND`; works on Windows and with a host name or IPv4 address |
| `5.2.2` | **Node.js 26 patched minimum 26.15.1**: `NODE_PATCHED_MINIMUMS` line 26 raised from `26.15.0` to `26.15.1` (V8 `JSON.parse` memory corruption, CVE-2026-143945, fixed 17 Dec 2026), so the session-start warning and the installer flag Node 26.15.0 as unpatched. No server API change | Node 26.15.0 counts as patched |
| `5.2.3` | **Installer without a terminal** (GH-280): a missing `.claude/` folder is created without a question when stdin is not a terminal; in a terminal the question stays. The hook scripts are unchanged; the version is raised so that the `?v=<hook version>` suffix of the install command changes and npx downloads the new installer. No server API change | Asks `Create it now? [Y/n]` even without a terminal; on a closed stdin it exits 0 with nothing installed |
| `5.3.0` | **Skill `loghub-api`** and its helper `pat-connect.js` (GH-268): an agent reads the user's data over the [public API](public-api.md) with a personal access token. The plugin gets a `skills/` folder; the bootstrap merges two more `Read` deny rules (`log-hub-pat.local`). The skill needs the server capability `pat-1` and says `server_too_old` without it. Installed skills keep using `/openapi/v1.json`, `#/api-reference`, `#/api-keys?tab=access-tokens`, `GET /api/v1/sessions/retention-days` and `pat.enabled` of `/health/version`, so none of them may be renamed or removed. No change to a hook route | Has no such skill; everything else works as before |
| `5.4.0` | **`loghub-api` skill finds its way faster**: `pat-connect.js` gets `routes` and `describe` (search `/openapi/v1.json` by words and by `operationId`) and `--token-file` (a token file of the user's own); `prepare` copies the API client `loghub-client.cjs` into the scripts folder; the skill says what "how long" and "latest" mean; a connection that worked is saved in `.artisyn/loghub-api/connection.json` and read when the skill loads (`pat-connect.js saved`). Installed skills now also name the `operationId` `getAnalyticsWorkTime` as an example. No change to a hook route | The agent downloads and searches the API document itself; a token must be in `log-hub-pat.local` |
| `5.5.0` | **`ARTISYN_PROJECT_ROOT` is no longer read** by any hook script (`project-root-override.js` is gone). A session in a linked worktree always uses the main checkout's config, work dir and `git.root`; `git.worktreeRoot` and `git.branch` still come from the worktree — the same values a worktree session without the variable already sent. For anyone who set it: `serverUrl` and the API key must be in the main checkout's config, the `loghub-api` token file is looked up there too, telemetry left unsent in the worktree's own work dir is not picked up by new sessions, and a launch dir outside any git checkout is always a silent no-op. **Upload jobs** (`schema: 1`, compatible both ways): `env` no longer carries the variable; a job queued by an older hook with the variable set still uploads the worktree's telemetry folder (`job.telemetryDir`), but with the main checkout's config, and is dropped when that config has no `serverUrl` or API key. The `session context:` line of `hook.log` loses its `ARTISYN_PROJECT_ROOT=` field. No payload shape, receiver or server change | Hooks `2.23.0`–`5.4.0` keep honouring the variable: with it set and the `cwd` inside it, config, work dir and `git.root` are that directory's (for a worktree, `git.root` equals `git.worktreeRoot`). The server accepts both |
| `5.6.0` | **`shell_result` on `PostToolUse`** of `Bash` / `PowerShell`: `{ files: [{ filePath, added, removed, changeKind }], unnamedFiles }`, derived on the machine from the `bashEditDiff` that Claude Code 2.1.269+ adds to the result ([rule](algorithms/shell-file-changes.md)). Absent when Claude Code recorded no change; the diff text and the command output are never sent. The server uses it only when the transcript has no such record, which is the case for workflow agents. An older server ignores the field; the extra bytes are a path and two numbers per changed file | Sends no `shell_result`: files that workflow agents change with shell commands stay uncounted. The root session and `Task` sub-agents are covered by their transcripts with any hook version |
| `5.6.1` | **Transcripts are found whatever the letter case of the drive** (Windows): the `~/.claude/projects/<slug>` folder is matched case-insensitively, and a subdirectory folder no longer switches off the lookup by session id ([rule](algorithms/transcript-folder-match.md)). `hook.log` gets one `claude transcripts: …` line per full run. No server API change | With `d:\repo` from VS Code and a `D--repo` folder, only `artisyn` and `claude-otel` were uploaded once any `d--repo-<subdir>` folder existed: the session never appeared in the list and nothing was logged. The transcripts stay on disk and are uploaded by the first `Stop` after the upgrade |
| `5.6.2` | **`js-yaml` 4.3.2 → 4.3.3** in the shipped `core.js` (CVE-2026-162278, [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j)). No event, config or server API change | The hook parses the YAML front matter of the skills, commands and agents in the repository; with 4.3.2 a crafted file could make that parse use excessive memory and CPU on the user's machine |
| `3.5.0` | Config only from the installed root, `requireHttps` only from `log-hub.local.json`, http warning / `requireHttps` refusal, `telemetryDir` inside the root, unapproved project MCP servers never probed, shell-free probes and `claude -p` with a minimal probe env, model allow-pattern, metadata-only personal snapshot entries (see "Hostile-repository hardening" above) | Reads config at the payload `cwd`'s git root (a nested repo can redirect it), probes every `.mcp.json` server (through a shell on Windows), sends full personal skill / rule / user MCP bodies (a hardened server strips them for non-owners) |
