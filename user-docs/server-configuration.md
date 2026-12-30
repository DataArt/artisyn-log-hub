# Server settings

The server is configured with environment variables. In a release install they live in the
`.env` file of the install directory; restart the app (`docker compose up -d`) after a change.

The main settings are below, the rarely needed ones in
[Background jobs and performance tuning](#background-jobs-and-performance-tuning). Settings that
matter for security, with their security relevance, are in
[Security Hardening & Configuration — Configuration reference](security-hardening.md#10-configuration-reference).
Variables that exist only for tests or internal use, and that you must not change, are listed for
information in [Internal variables](internal-variables.md).

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | — | **Required.** PostgreSQL connection string. |
| `PORT` | `3000` | HTTP listen port. |
| `ENV_NAME` | `local` | Name of this installation, shown in square brackets before the app name at the top of every page, for example to tell a test server from the real one. |
| `AUTH_MODE` | `password` | See [Authentication modes](authentication-modes.md). The release install sets `none`; the example configuration of a source checkout sets `password-confirm`. |
| `PASSWORD_POLICY` | `long` | Password strength in Modes 2/3 and `strict-managed`: `any`, `mid` or `long`. |
| `SESSION_SECRET` | generated | Optional. Generated and stored in the database when unset. |
| `PUBLIC_BASE_URL` | — | Externally reachable URL, used for the links in emails. Required in production for Modes 2/3, and always for `strict-managed`. |
| `ALLOWED_EMAIL_DOMAINS` | any | Mode 3 sign-up allow-list, comma-separated domains. In `strict-managed`, the domains an admin can create accounts for. In `cognito-oauth`, the domains whose sign-in is accepted. |
| `ADMIN_CONTACT_EMAIL` | — | Required for Mode 3, `strict-managed` and `cognito-oauth`. In the last two it is the admin account. |
| `COGNITO_ISSUER`, `COGNITO_DOMAIN`, `COGNITO_CLIENT_ID`, `COGNITO_CLIENT_SECRET`, `COGNITO_REDIRECT_URI`, `COGNITO_LOGOUT_URI` | — | **Required for `cognito-oauth`.** The Cognito user pool, its domain and app client, and the callback (`<base>/api/v1/auth/cognito/callback`) and sign-out (`<base>/`) URLs registered on it. |
| `COGNITO_SCOPES` | `openid email profile` | `cognito-oauth` only. Must include `openid`. |
| `COGNITO_IDENTITY_PROVIDER` | none | `cognito-oauth` only. Federated provider sent as `identity_provider`; also the login button label. |
| `COGNITO_EMAIL_CLAIM` | `email` | `cognito-oauth` only. Token claim holding the email; `email` counts only with `email_verified=true`. |
| `COGNITO_NAME_CLAIMS` | `given_name,family_name` | `cognito-oauth` only. Claims joined with a space for the display name; `name` when none is present. |
| `COGNITO_EMAIL_FALLBACK` | `false` | `cognito-oauth` only. `true` uses the `email` claim when `COGNITO_EMAIL_CLAIM` is missing, only with `email_verified=true`. |
| `COGNITO_ALLOWED_PROVIDERS`, `COGNITO_PROVIDER_EMAIL_DOMAINS` | none | `cognito-oauth` only. Identity providers allowed to sign in, and `Provider:domain` bindings. See [Security hardening](security-hardening.md) §3.2a. |
| `REQUIRE_SECURE_CONFIG` | `false` | Public mode for an internet-facing server: refuses unsafe settings at startup and turns on the public limits. |
| `COOKIE_SECURE` | `true` | Set `false` when served over plain HTTP. |
| `TRUST_PROXY` | `false` | Set when running behind a reverse proxy. When enabled it overrides `COOKIE_SECURE`. |
| `SESSION_RETENTION_DAYS` | `30` | Sessions older than this are deleted. Also how long revoked and expired access tokens and the figures of their use are kept. |
| `M2M_TOKEN_HASHES` | — | Turns on the M2M API, with which a larger platform manages users, teams, API keys and repositories. Hash values of the accepted tokens, comma-separated; never a token itself. A malformed value stops the server at startup. See [Connect a larger platform](m2m-api.md). |
| `M2M_LOG_RETENTION_DAYS` | `365` | Days the records of the M2M log (Admin panel → M2M) are kept. |
| `PAT_ENABLED` | — | `false` forces personal access tokens off, whatever the admin panel says. Any other value has no effect. See [Manage access tokens](access-tokens-admin.md). |
| `PAT_MAX_LIFETIME_DAYS` | — | Upper bound, in days, for the maximum lifetime of access tokens that an admin can set. A value that is not a positive whole number stops the server at startup. |
| `PAT_MAX_CONCURRENT_REQUESTS` | `1000` | Requests with access tokens that each worker process answers at the same time; more get `429`. |
| `LOGS_MAX_BODY_MB` | `2500` | Largest log upload, in MiB of unpacked data (`128` in public mode). |
| `LOGS_MAX_LINE_MB` | `16` | Longest line of an uploaded log, in MiB, 1-200. See [Very large transcripts](#very-large-transcripts). |
| `IMPORT_MAX_ENTRY_BYTES` | `2621440000` | Largest file inside an imported zip, unpacked (2,500 MiB). Fixed limits below it: 400 MiB for a `.json` file, 200 MiB for one line of a transcript. All import limits: [Security hardening](security-hardening.md) §6.4. |
| `LOGHUB_WORKERS` | computed | Number of server worker processes, 1-15. By default one per two CPUs (at least 3, at most 15), but never more than one per 512 MiB of memory (the container limit, or the host RAM) — so a 1 GB host runs one. See [Sizing](sizing.md). |
| `LOG_RETENTION_DAYS` | `5` | Days of server app logs (`logs/app-*.log`) kept, today included. `0` = no age limit. |
| `SQL_LOG_RETENTION_DAYS` | `3` | Days of server SQL logs (`logs/sql-*.log`) kept, today included. `0` = no age limit. |
| `LOG_RETENTION_MAX_MB` | `100` | Cap on the total size of those log files; the oldest are deleted first, today's never. `0` = no cap. Checked at startup and hourly. |
| `SESSION_PART_CACHE_ENABLED` | on | Disposable file cache of session-log parts already served, so repeated reads skip the database. `false` turns it off. |
| `SESSION_PART_CACHE_DIR` | `<UPLOAD_QUEUE_DIR>/part-cache` | Cache folder. Safe to delete at any time, with the server running or stopped; it need not be backed up. |
| `SESSION_PART_CACHE_TTL_DAYS` | `14` | Cached files not read for this many days are deleted. |
| `SESSION_PART_CACHE_MAX_MB` | `1024` | Cap on the total size of the cache; the least recently read files are deleted first. |
| `SESSION_PART_CACHE_SWEEP_INTERVAL_MS` | `10800000` | How often the cache is checked against the two limits above, in milliseconds (3 hours); also at startup. |
| `AI_TOOL_VERSION_CHECK_ENABLED` | on | `false` turns off the outbound npm version check. |
| `LOG_HUB_RELEASE_CHECK_ENABLED` | on | New Log Hub release check for the admin badge: one `api.github.com` call per 24 h, official release images only. Only `false` turns it off (air-gapped installs). |
| `MODEL_PRICING_FETCH_ENABLED` | on | `false` turns off the outbound pricing-page fetch. |
| `BUDGET_CHECK_INTERVAL_MS` | `300000` | How often the budget threshold job runs, in milliseconds (5 minutes). |
| `BUDGET_CHECK_ENABLED` | on | `false` turns off the budget threshold job: no new budget notices or emails. |
| `SECRET_PATTERN_TIME_LIMIT_MS` | `50` | Longest time one team or repository [secret pattern](secret-audit.md#teams) may run on one transcript, in milliseconds. A pattern that takes longer is switched off with the reason *time-limit*. Raise it when a slow or busy server switches off good patterns, but keep it small: the server process does nothing else while a pattern runs. |

Mode-specific settings (SMTP for Modes 2/3 and `strict-managed`, `AZURE_*` for Mode 4) are
described in [Security Hardening & Configuration](security-hardening.md) §3.2–§3.4. What
`strict-managed` needs (`ADMIN_CONTACT_EMAIL` is also its first admin) is in
[Authentication modes](authentication-modes.md#strict-managed-admin-provisioned-users); the
`cognito-oauth` setup, step by step, in
[Authentication modes — AWS Cognito](authentication-modes.md#aws-cognito-cognito-oauth).

## Background jobs and performance tuning

You rarely need these: the defaults suit a normal install. They go into `.env` like the settings
above. Times are in milliseconds unless the table says otherwise. A value that is not a positive
number falls back to the default, except where noted.

**Background work under load.** Rebuilds, backfills and similar jobs give way to normal requests
when the CPU is busy.

| Variable | Default | Notes |
|---|---|---|
| `REBUILD_SLOWDOWN_CPU_PERCENT` | `60` | Below this CPU load background work runs at once; above it each step waits a little. |
| `REBUILD_PAUSE_CPU_PERCENT` | `99` | At or above this CPU load background work pauses. |
| `REBUILD_MAX_DELAY_MS` | `10000` | Longest wait before one step while the load is between the two values above. |
| `REBUILD_HARD_CAP_MS` | `300000` | Paused work runs anyway after this time (5 minutes). |
| `REBUILD_LOAD_SAMPLE_MS` | `2000` | How often the CPU load is measured. |

**Upload queue.**

| Variable | Default | Notes |
|---|---|---|
| `UPLOAD_QUEUE_MAX_ATTEMPTS` | `5` | How many times an upload is tried before it is marked as failed. `1` = no retry. |
| `UPLOAD_QUEUE_INTERVAL_MS` | `1000` | How often each worker process looks for waiting uploads. |
| `UPLOAD_QUEUE_TICK_BUDGET_MS` | `500` | How long one such pass keeps taking further uploads. At least one is processed per pass, also with `0`. |
| `UPLOAD_QUEUE_LEASE_TIMEOUT_MS` | `180000` | An upload whose processing shows no progress for this long is taken over and tried again (3 minutes). Do not set it low: slow but healthy uploads would be stopped. |
| `UPLOAD_QUEUE_PARTIAL_UPLOAD_TTL_MS` | `86400000` | An upload sent in parts that gets no new part for this long is deleted (24 hours). |
| `UPLOAD_QUEUE_PARTIAL_UPLOAD_SWEEP_INTERVAL_MS` | `600000` | How often such unfinished uploads are looked for. |
| `UPLOAD_QUEUE_STATS_WINDOW_MS` | `900000` | Period of the worker figures in **Admin → Upload Queue** (15 minutes). |
| `UPLOAD_QUEUE_MEASUREMENT_RETENTION_MS` | `604800000` | How long the measurements behind those figures are kept; also the period of the average speed (7 days). |
| `UPLOAD_QUEUE_MEASUREMENT_PRUNE_INTERVAL_MS` | `300000` | How often old measurements are deleted. |

**Job intervals.** A shorter interval shows results sooner and costs more database work.

| Variable | Default | Notes |
|---|---|---|
| `SECRET_SCAN_INTERVAL_MS` | `30000` | [Secret audit](secret-audit.md): how often transcripts waiting for a scan are looked for. A scan also starts right after an upload. |
| `SECRET_SCAN_BATCH` | `20` | Secret audit: transcripts per pass (a count). |
| `TOOL_USAGE_REBUILD_INTERVAL_MS` | `15000` | Rebuild of the data of the Tools/MCP tab; also right after an upload. |
| `TOOL_USAGE_REBUILD_BATCH` | `20` | Sessions per pass of that rebuild (a count). |
| `SESSION_COST_RECOMPUTE_INTERVAL_MS` | `10000` | Recalculation of stored session costs after a price change. |
| `TEAM_REPO_RECOMPUTE_INTERVAL_MS` | `5000` | Recalculation of team figures after a repository is added to a team or its session rules change. |
| `OTEL_PROJECTION_INTERVAL_MS` | `5000` | Processing of received OpenTelemetry data for the OTEL tabs. Sessions that went quiet are finalised every 12 intervals. |
| `OTEL_REALTIME_MIN_INTERVAL_MS` | `5000` | Shortest time between two live OpenTelemetry sends of one hook. Lower values count as `5000`; raise it to reduce traffic. |
| `LOG_BODY_GZ_INTERVAL_MS` | `15000` | Creation of the compressed copies of session logs. |
| `LOG_BLOCKS_MIGRATION_INTERVAL_MS` | `300000` | Passes of the [upgrade to block storage](#upgrade-to-block-storage), with a retry of logs that failed. |
| `WORKFLOWS_BACKFILL_INTERVAL_MS` | `15000` | Filling in of workflow data for sessions stored by earlier versions. |
| `SESSION_REEXTRACT_INTERVAL_MS` | `15000` | Repeated extraction of session data that is out of date. |
| `DELETED_SESSION_CLEANUP_INTERVAL_MS` | `60000` | Cleanup of data that arrived for deleted sessions. |
| `EXPORT_IMPORT_CLEANUP_INTERVAL_MS` | `300000` | Cleanup of expired export files and import jobs. |
| `TURN_END_ADVISOR_ORPHAN_CLEANUP_INTERVAL_MS` | `1800000` | Cleanup of cost advisor records that have no session. |
| `TURN_END_ADVISOR_ORPHAN_RETENTION_MS` | `86400000` | How long such records are kept before that cleanup (24 hours). |
| `AI_TOOL_VERSION_CHECK_INTERVAL_MS` | `3600000` | How often the server checks whether the npm version check is due. The request itself is made at most once per 24 h. |

**Requests.**

| Variable | Default | Notes |
|---|---|---|
| `SESSION_LOGS_MAX_CONCURRENT_STREAMS` | `2` | Session logs each worker process sends at the same time; further requests wait in line. |
| `API_GZIP_MIN_BYTES` | `8192` | API answers of at least this size, in bytes, are sent compressed. |

## Very large transcripts

The server processes, stores and shows a session log in blocks of about 4 MB. Its memory use does not
grow with the size of the log, so a small server takes a transcript of several hundred megabytes; it
only needs more time ([Sizing](sizing.md#very-large-transcripts)).

One line of a log is the exception, because a line is always processed whole and needs about 13 times
its size in memory. So an upload with a line over `LOGS_MAX_LINE_MB` fails at once. The hook's warning
and **Admin → Upload Queue** name the session, the line and its size. The file is kept: raise the
limit in `.env`, restart, and choose **Reprocess failed**.

While a log is processed, the server keeps temporary files in `upload-queue/ingest-tmp/`. Leave free
disk space of about 1.5 times your largest log for each upload processed at the same time.

## Upgrade to block storage

Versions up to 1.7 stored each log as one database value. After the upgrade a background job moves
the stored logs to blocks. You do not have to start it.

- **Back up first**: the database, `.env` and the data folder. The older version cannot read the
  blocks, so the only way back is that version plus a backup made before the upgrade.
- **Keep as much disk space free as the database uses now** (**Admin → System** shows its size). The
  job usually needs far less, about 10 % in our test. It can need nearly that much when many uploads
  arrive meanwhile. Afterwards the database is smaller or about the same size.
- All sessions can be read while the job runs, and uploads are taken as usual. The job gives way to
  normal load and continues after a restart.
- **Admin → System** shows how many logs have moved, how many remain and the last error. The card
  disappears when everything has moved.

## Budget threshold job

A background job checks every [budget](budgets.md) every `BUDGET_CHECK_INTERVAL_MS`: it computes
the spend of the budget's current period and raises a notice for each newly crossed threshold.
It runs inside the server, never while sessions are uploaded, so it does not slow down uploads
or the session list. With several server workers each one runs it; a notice is still written
and emailed only once.

Notices always appear in the app (the bell and the banner). **Emails** are sent only when the
mail service is configured — the same SMTP settings that Modes 2/3 use for sign-up and password
reset (`SMTP_HOST` and the rest, see the link above); there is no separate mail setup for
budgets. The mail service is used only in Modes 2/3 and `strict-managed` (`AUTH_MODE`
`password`, `password-confirm` or `strict-managed`) with `SMTP_HOST` set. In Mode 1 (`none`), Mode 4 (Entra ID), `cognito-oauth` and Mode 2
without SMTP, notices are in-app only and the budget event log records *Email skipped*. The link in the email is built from
`PUBLIC_BASE_URL`; without it the email is sent without a link.

With `BUDGET_CHECK_ENABLED=false` budgets, the Spend tab, the Budget burn view and the Budget
report still work; only the notices stop.
