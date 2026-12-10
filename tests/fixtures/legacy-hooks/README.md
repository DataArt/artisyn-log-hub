# Frozen legacy hooks

Historical versions of `hook/.claude/telemetry_tool/`, frozen for the backward-compatibility
scenario S-COMPAT-01 (`tests/scenarios/hook/s-compat-01.spec.ts`). Each directory is one version as
it shipped; `FROZEN.json` names the source commit. Tests (`__tests__/`) and env files are left out.

Never edit or refresh these files: they stand for users who keep an old hook for a long time.

| Version | Commit | Why this one |
|---|---|---|
| `1.6.2` | `38b0d4f` (`4d4e6d9^`) | the last version before 1.7.0; uploads only through `POST /api/v1/logs`, which the server no longer has |
| `2.6.1` | `de89d03` (`577386b^`) | the last version before 2.8.0 (there is no 2.7.x); v2 uploads with 900 KB chunks |
| `2.28.0` | `b61f344` | the last version without OTEL traces / realtime (`POST /api/v2/otel-realtime`); OTEL logs only through chunk uploads; also the last per-project-receiver hook |
| `2.32.3` | `ca6f6fb` | the last version before 3.0.0: no upload job queue (every `Stop` uploads in-process under the per-repo lock), and its shared `otel-receiver.js` writes no `heartbeat.json` and runs no jobs |
| `3.1.0` | `c957bce` (tag `v1.5.1`) | the hook of the last release before append uploads (3.3.0; 3.2.0 was never released): every `Stop` re-sends a grown transcript whole through `POST /api/v2/logs`, never `/api/v2/logs/append` |
| `3.4.0` | `c0ea8cb` (tag `v1.5.5`) | the hook of the release before public-deploy hardening (1.6): it treats the API key as opaque, so a format-2 key (`<slug>-<26>-<26>`) must work with it unchanged; it reads `serverUrl`/`apiKey` from the tracked config and uploads the full harness bodies |
| `4.0.0` | `ce56d9f` (tag `v1.6.7`) | the hook of the release before the keyless receiver registry (4.1.0): its shared receiver persists `realtime.apiKey` in `~/.artisyn/otel/registry.json`, its register body sends the key and no `keyPath`, and it never stops a shared receiver — the mixed-version steps (4.0.0 receiver with a 4.1.0 hook and the other way round, forced replacement) run against it |

Add a version with `node scripts/scenarios/freeze-legacy-hook.mjs --commit <sha> [--label <version>]`
(see `tests/scenarios/README.md`).
