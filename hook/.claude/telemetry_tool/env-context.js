'use strict';
const fs = require('fs');
const path = require('path');
const {hookLog} = require('./hook-log');
const {resolveInstalledRoot, classifyServerUrl, checkTelemetryDir, isValidModelName} = require('./hook-guards');
const {readPortFile} = require('./user-state');
const {claimSessionWarning} = require('./throttle-state');
const {claudeConfigDir} = require('./claude-config-dir');

const HOOK_FILE = 'env-context.js';

// Config files are anchored at the installed project root (hook-guards.js `resolveInstalledRoot`,
// hook 3.5.0 / FR-19), not at the payload cwd's git root: a session that `cd`s into a nested or
// cloned repository never takes that repository's config.
const CONFIG_DIR_SEGMENTS = ['.artisyn', 'config'];
const BASE_CONFIG_NAME = 'log-hub.json';
const LOCAL_CONFIG_NAME = 'log-hub.local.json';
const BASE_CONFIG_LABEL = '.artisyn/config/log-hub.json';
const LOCAL_CONFIG_LABEL = '.artisyn/config/log-hub.local.json';

// A transiently-unreadable file (e.g. mid-write on a slow disk) gets one retry
// before being treated as malformed.
const READ_RETRY_DELAY_MS = 50;

// ---------------------------------------------------------------------------
// Config key defaults + type table
//
// | Key                            | Default   | Type     |
// |---------------------------------|-----------|----------|
// | telemetryDir                    | ''        | string   |
// | jsonCompact                     | false     | boolean  |
// | serverUrl                       | ''        | string   |
// | sendLogsTimeoutMs               | 10000     | number   |
// | sendLogsOnPromptEnabled         | true      | boolean  |
// | sendLogsOnPromptTimeoutMs       | 60000     | number   |
// | otelEnabled                     | true      | boolean  |
// | otelReceiverPort                | 0         | number   |
// | otelReceiverIdleTimeoutMs       | 600000    | number   |
// | otelReceiverMaxBodyKb           | 8192      | number   |
// | otelRetentionDays               | 7         | number   |
// | mcpProbeTimeoutMs               | 3000      | number   |
// | turnEndCostAdvisorModel          | 'sonnet'  | string   |
// | turnEndCostAdvisorLlmTimeoutMs   | 600000    | number   |
// | turnEndCostAdvisorMaxPromptSizeKb| 60        | number   |
// | sessionAttributionMaxPromptSizeKb| 60        | number   |
// | sessionAttributionLlmModel       | 'haiku'   | string   |
// | sessionAttributionLlmTimeoutMs   | 600000    | number   |
// | okf                              | {exclude:[], external:true} | object |
// | toolWrap                         | true      | boolean  |
// | toolWrapConfigTimeoutMs          | 2000      | number   |
// | otelRealtime                     | true      | boolean  |
// | otelRealtimeIntervalMs           | 5000      | number   |
// | otelTraces                       | undefined | boolean  |
// | otelPortPin                      | undefined | number   |
//
// `otelPortPin` (hook 4.0.0+, local file, written only by the installer's `--otel-port`) is rule 0
// of the shared-port choice in `user-state-bootstrap.js`: a home with no `~/.artisyn/otel/port.json`
// yet gets this port. A session never rewrites an existing `port.json` with it. Older hooks ignore it.
// `otelRealtime` / `otelRealtimeIntervalMs` (hook 2.29.0+) gate the OTEL receiver's realtime
// channel (`otel-receiver.js`, which reads them itself with `fs` — it cannot require this module):
// `otelRealtime: false` turns it off; the interval is clamped there to at least 5000 ms and the
// server can raise it further. The regular chunk upload is unaffected by both.
// `otelTraces` (hook 2.29.0+) records the installer's answer to the trace-keys question. It has
// no default on purpose: absent means "never asked" (an older install), and only `true` makes the
// SessionStart endpoint self-check also check `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`.
//
// `toolWrap` / `toolWrapConfigTimeoutMs` (hook 2.27.0+) gate the CLI tool wrapper
// (`tool-wrap-config.js`): `toolWrap: false` is a local kill switch (as is env
// `LOGHUB_TOOL_WRAP=0`), and the timeout bounds the monitored-tools config fetch.
//
// `okf` (hook 2.26.0+) configures the OKF knowledge-base snapshot (`okf-snapshot.js`):
// `okf.exclude` is a list of repo-relative globs (`**`, `*`, `?`) whose files/folders are never
// scanned for bundles. Like every top-level key, `log-hub.local.json`'s `okf` replaces
// `log-hub.json`'s whole object (shallow merge) — the two `exclude` lists are not concatenated.
// A non-array `exclude` is dropped (treated as `[]`) with one warn line. The built-in
// `tmp/**` exclusion lives in `okf-snapshot.js` and is always applied on top of this list.
// `okf.external` (hook 5.0.0+, default `true`) turns the detection of OKF knowledge bases outside
// the session's repository on or off (`okf-external.js`); anything but a boolean is the default,
// with one warn line. Older hooks ignore the key.
//
// The 6 keys above configure `post-turn-analysis-worker.js`'s advisor/attribution
// branches — see that file's own header comment for what each gates. Their timeout defaults are
// 10 minutes: both branches run detached, off the interactive path, and their
// `claude -p` evaluation may itself read several files/skills worth of context, so nothing here
// is waiting on a blocked user turn.
//
// The `guardrail*` keys of hooks before 2.19.0 (the removed PreToolUse guardrail) are no longer
// listed: an old config that still carries them gets them merged through as unknown keys, unused.
// The same holds for `context` (session key/value labels) since hook 3.4.0: session tags now come
// from `OTEL_RESOURCE_ATTRIBUTES`, `prompt_start` no longer carries `context`, and an old config
// that still has the key is merged through silently, unused (no warning).
//
// `apiKey` and any other key not listed above are not subject to this table:
// they are merged through unchanged (no default, no type coercion).
//
// Hook 3.5.0 (FR-19/FR-20/FR-22 of the 2026-12-04 public-deploy hardening):
//  - `serverUrl` and `apiKey` are merged like every other key: both files are read and the local
//    file wins (a teammate's tracked `serverUrl` keeps working; new installs write it locally).
//  - `requireHttps` (boolean, local file only — a value in the tracked file is ignored; written by
//    the installer for an https server): a plain `http://` serverUrl to a non-loopback host is then
//    refused (serverUrl treated as unset); without it such a URL only warns, once per session.
//  - `telemetryDir` must resolve inside the installed root: a UNC path or a path outside it is
//    rejected with a warning and the default directory is used.
//  - the two model keys must match the allow-pattern `^[A-Za-z0-9._:\[\]-]{1,100}$` (type `model`).
//
// The numeric `otel*` keys accept `0` here (`matchesType` allows it), but `0` is only
// meaningful for `otelReceiverPort` ("not yet allocated by the installer"). For
// `otelReceiverIdleTimeoutMs`, `otelReceiverMaxBodyKb` and `otelRetentionDays` a `0`
// means "use the default" and is resolved by `resolveOtelNumber()` at each consumer,
// not by a second validation layer inside `matchesType`.
// ---------------------------------------------------------------------------
const CONFIG_DEFAULTS = {
  telemetryDir: '',
  jsonCompact: false,
  serverUrl: '',
  sendLogsTimeoutMs: 10000,
  sendLogsOnPromptEnabled: true,
  sendLogsOnPromptTimeoutMs: 60000,
  otelEnabled: true,
  otelReceiverPort: 0,
  otelReceiverIdleTimeoutMs: 600000,
  otelReceiverMaxBodyKb: 8192,
  otelRetentionDays: 7,
  mcpProbeTimeoutMs: 3000,
  turnEndCostAdvisorModel: 'sonnet',
  turnEndCostAdvisorLlmTimeoutMs: 600000,
  turnEndCostAdvisorMaxPromptSizeKb: 60,
  sessionAttributionMaxPromptSizeKb: 60,
  sessionAttributionLlmModel: 'haiku',
  sessionAttributionLlmTimeoutMs: 600000,
  okf: { exclude: [], external: true },
  toolWrap: true,
  toolWrapConfigTimeoutMs: 2000,
  otelRealtime: true,
  otelRealtimeIntervalMs: 5000,
  otelTraces: undefined,
  otelPortPin: undefined,
};

const CONFIG_TYPES = {
  telemetryDir: 'string',
  jsonCompact: 'boolean',
  serverUrl: 'string',
  sendLogsTimeoutMs: 'number',
  sendLogsOnPromptEnabled: 'boolean',
  sendLogsOnPromptTimeoutMs: 'number',
  otelEnabled: 'boolean',
  otelReceiverPort: 'number',
  otelReceiverIdleTimeoutMs: 'number',
  otelReceiverMaxBodyKb: 'number',
  otelRetentionDays: 'number',
  mcpProbeTimeoutMs: 'number',
  turnEndCostAdvisorModel: 'model',
  turnEndCostAdvisorLlmTimeoutMs: 'number',
  turnEndCostAdvisorMaxPromptSizeKb: 'number',
  sessionAttributionMaxPromptSizeKb: 'number',
  sessionAttributionLlmModel: 'model',
  sessionAttributionLlmTimeoutMs: 'number',
  okf: 'object',
  toolWrap: 'boolean',
  toolWrapConfigTimeoutMs: 'number',
  otelRealtime: 'boolean',
  otelRealtimeIntervalMs: 'number',
  otelTraces: 'boolean',
  otelPortPin: 'number',
};

function matchesType(value, type) {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'model':
      return isValidModelName(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'array':
      return Array.isArray(value);
    case 'object':
      // A plain JSON object: not null, not an array.
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'number':
      // Reject NaN/Infinity and negative numbers (a negative timeout/size is
      // never meaningful for any of today's numeric keys).
      return typeof value === 'number' && Number.isFinite(value) && value >= 0;
    default:
      return true;
  }
}

/**
 * Coerce a single merged raw value against the documented default/type table.
 * `null`/`undefined` -> default, silently (an "absent" key is expected and not a
 * misconfiguration). Present-but-wrong-type/out-of-range -> default + one
 * `hookLog(..., 'warn', ...)` line naming `fileLabel` and `key`. Keys that are not
 * part of `CONFIG_DEFAULTS` (e.g. `apiKey`) are returned unchanged, uncoerced.
 * @param {string} key
 * @param {*} value - the merged raw value for this key (before defaulting)
 * @param {string} fileLabel - display label of the file this value came from
 * @param {string|null} cwd
 * @returns {*}
 */
function coerceConfigValue(key, value, fileLabel, cwd) {
  if (!Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, key)) return value;
  if (value === null || value === undefined) return cloneDefault(key);

  const type = CONFIG_TYPES[key];
  if (matchesType(value, type)) {
    return key === 'okf' ? normalizeOkfConfig(value, fileLabel, cwd) : value;
  }

  let shown;
  try {
    shown = JSON.stringify(value);
  } catch {
    shown = String(value);
  }
  hookLog(
    HOOK_FILE,
    null,
    'warn',
    `${fileLabel}: invalid value for "${key}" (${shown}) — falling back to default ${JSON.stringify(CONFIG_DEFAULTS[key])}`,
    cwd,
  );
  return cloneDefault(key);
}

/**
 * The default for `key`; object/array defaults are cloned so a caller mutating its config can
 * never change `CONFIG_DEFAULTS` for the rest of the process.
 * @param {string} key
 * @returns {*}
 */
function cloneDefault(key) {
  const value = CONFIG_DEFAULTS[key];
  if (value !== null && typeof value === 'object') return JSON.parse(JSON.stringify(value));
  return value;
}

/**
 * Normalise an `okf` object (already known to be a plain object): `exclude` absent -> `[]`;
 * present but not an array -> `[]` plus one warn line; non-string or blank entries are dropped.
 * `external` (hook 5.0.0+) absent -> `true`; present but not a boolean -> `true` plus one warn line.
 * Other sub-keys are kept as they are (an older hook ignores them, a newer one may read them).
 * @param {Record<string, *>} value
 * @param {string} fileLabel
 * @param {string|null} cwd
 * @returns {Record<string, *> & {exclude: string[]}}
 */
function normalizeOkfConfig(value, fileLabel, cwd) {
  const raw = value.exclude;
  let exclude = [];
  if (Array.isArray(raw)) {
    exclude = raw.filter((p) => typeof p === 'string' && p.trim() !== '');
  } else if (raw !== undefined && raw !== null) {
    let shown;
    try {
      shown = JSON.stringify(raw);
    } catch {
      shown = String(raw);
    }
    hookLog(HOOK_FILE, null, 'warn',
      `${fileLabel}: invalid value for "okf.exclude" (${shown}) — expected an array of globs, ignoring it`, cwd);
  }
  let external = true;
  if (typeof value.external === 'boolean') {
    external = value.external;
  } else if (value.external !== undefined && value.external !== null) {
    let shown;
    try {
      shown = JSON.stringify(value.external);
    } catch {
      shown = String(value.external);
    }
    hookLog(HOOK_FILE, null, 'warn',
      `${fileLabel}: invalid value for "okf.external" (${shown}) — expected true or false, using true`, cwd);
  }
  return {...value, exclude, external};
}

// ---------------------------------------------------------------------------
// Synchronous sleep (used only for the single read retry below)
// ---------------------------------------------------------------------------
function sleepSync(ms) {
  try {
    const sab = new SharedArrayBuffer(4);
    Atomics.wait(new Int32Array(sab), 0, 0, ms);
  } catch {
    // Atomics.wait unavailable in this runtime — fall back to a busy-wait.
    const end = Date.now() + ms;
    while (Date.now() < end) { /* spin */ }
  }
}

/**
 * Read + parse one JSON config file, with:
 *  - a missing file (ENOENT) treated as silently absent (no warn)
 *  - any other read error retried once after ~50ms, then treated as malformed
 *  - malformed JSON, or a non-object JSON root, treated as malformed
 * A malformed file logs exactly one [warn] line and is treated as an empty object
 * (every key it would have contributed instead falls through to its default, unless
 * the other config file supplies that key).
 * @param {string} filePath
 * @param {string} fileLabel
 * @param {string|null} cwd
 * @returns {{data: Record<string, *>, found: boolean}}
 */
function readRawConfigFile(filePath, fileLabel, cwd) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return {data: {}, found: false};
    }
    sleepSync(READ_RETRY_DELAY_MS);
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (err2) {
      if (err2 && err2.code === 'ENOENT') {
        return {data: {}, found: false};
      }
      hookLog(HOOK_FILE, null, 'warn',
        `${fileLabel} could not be read (${err2.message}) — using defaults for this file`, cwd);
      return {data: {}, found: true};
    }
  }

  let parsed;
  try {
    // A leading UTF-8 BOM (Windows Notepad, PowerShell 5 `Out-File`/`Set-Content -Encoding utf8`)
    // is not part of the JSON (hook 5.1.0+; before, such a file was "not valid JSON").
    parsed = JSON.parse(raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw);
  } catch (err) {
    hookLog(HOOK_FILE, null, 'warn',
      `${fileLabel} is not valid JSON (${err.message}) — using defaults for this file`, cwd);
    return {data: {}, found: true};
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    hookLog(HOOK_FILE, null, 'warn',
      `${fileLabel} root is not a JSON object — using defaults for this file`, cwd);
    return {data: {}, found: true};
  }
  return {data: parsed, found: true};
}

/**
 * Shallow-merge local over base: local overrides base per top-level key, except that
 * `null` in local means "absent" and falls through to base's own value for that key.
 * @param {Record<string, *>} base
 * @param {Record<string, *>} local
 * @returns {Record<string, *>}
 */
function shallowMergeConfigs(base, local) {
  const merged = {...base};
  for (const [key, value] of Object.entries(local)) {
    if (value === null) continue;
    merged[key] = value;
  }
  return merged;
}

/**
 * Whether local's own value should be treated as the source for `key` (present, non-null).
 * @param {Record<string, *>} local
 * @param {string} key
 * @returns {boolean}
 */
function localOwnsKey(local, key) {
  return Object.prototype.hasOwnProperty.call(local, key) && local[key] !== null;
}

// Per-process memo of warnings already written, so a caller without a session id (an OTEL sweep,
// a queued job) does not repeat the same line on every `loadConfig`.
const processWarnings = new Set();

/**
 * Write a hardening warning at most once per session (`throttle-state.js` marks) and once per
 * process.
 * @param {string|null} sessionId
 * @param {string} key
 * @param {string} message
 * @param {string|null} cwd
 */
function warnOncePerSession(sessionId, key, message, cwd) {
  const memo = `${sessionId || ''}\0${key}`;
  if (processWarnings.has(memo)) return;
  processWarnings.add(memo);
  if (sessionId && !claimSessionWarning(sessionId, `config-${key}`, cwd)) return;
  hookLog(HOOK_FILE, sessionId || null, 'warn', message, cwd);
}

/**
 * Load and merge `.artisyn/config/log-hub.json` + `.artisyn/config/log-hub.local.json`,
 * anchored at the installed project root (`resolveInstalledRoot(cwd)`). Returns one plain config
 * object with every documented key present (defaulted/coerced per `CONFIG_DEFAULTS`/`CONFIG_TYPES`)
 * plus any unrecognized keys passed through unchanged. The local file wins key by key;
 * `requireHttps` comes from the local file only, and the FR-20 checks run here (see the table
 * comment above).
 * No memoisation: each call re-reads from disk.
 * @param {string|null} [cwd]
 * @param {{ sessionId?: string|null }} [opts] - the session the one-per-session warnings are
 *   counted against
 * @returns {Record<string, *>}
 */
function loadConfig(cwd, opts = {}) {
  const sessionId = opts && typeof opts.sessionId === 'string' && opts.sessionId ? opts.sessionId : null;
  const root = resolveInstalledRoot(cwd);
  const configDir = path.join(root, ...CONFIG_DIR_SEGMENTS);
  const baseFilePath = path.join(configDir, BASE_CONFIG_NAME);
  const localFilePath = path.join(configDir, LOCAL_CONFIG_NAME);

  const baseResult = readRawConfigFile(baseFilePath, BASE_CONFIG_LABEL, cwd);
  const localResult = readRawConfigFile(localFilePath, LOCAL_CONFIG_LABEL, cwd);

  if (!baseResult.found && !localResult.found) {
    hookLog(HOOK_FILE, null, 'warn',
      `neither ${BASE_CONFIG_LABEL} nor ${LOCAL_CONFIG_LABEL} was found under the project root — ` +
      'running on hook defaults; telemetryDir/serverUrl settings are unconfigured', cwd);
  }

  // `requireHttps` is local-only: a tracked file must not switch the http refusal on or off for
  // every checkout.
  const trackedData = {...baseResult.data};
  delete trackedData.requireHttps;

  const merged = shallowMergeConfigs(trackedData, localResult.data);

  const config = {};
  for (const key of Object.keys(CONFIG_DEFAULTS)) {
    const fileLabel = localOwnsKey(localResult.data, key) ? LOCAL_CONFIG_LABEL : BASE_CONFIG_LABEL;
    config[key] = coerceConfigValue(key, merged[key], fileLabel, cwd);
  }
  // Unrecognized keys (e.g. apiKey) survive unchanged.
  for (const key of Object.keys(merged)) {
    if (!Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, key)) {
      config[key] = merged[key];
    }
  }

  // FR-20: telemetryDir must stay inside the installed root.
  const dirCheck = checkTelemetryDir(config.telemetryDir, root);
  if (!dirCheck.ok) {
    const fileLabel = localOwnsKey(localResult.data, 'telemetryDir') ? LOCAL_CONFIG_LABEL : BASE_CONFIG_LABEL;
    warnOncePerSession(sessionId, 'telemetry-dir',
      `${fileLabel}: telemetryDir ${JSON.stringify(config.telemetryDir)} is rejected — ${dirCheck.reason}; ` +
      'using the default .artisyn/ai_work_dir/telemetry. Fix: set telemetryDir to a path inside the project', cwd);
    config.telemetryDir = '';
  }

  // FR-20: plain http to a non-loopback host is refused only under `requireHttps`. Without it,
  // plain http is a deliberate choice (a LAN server is often http only): the installer says so
  // once at install time, and the hook stays quiet — a warning on every session that the user
  // cannot clear would teach them to ignore the hook's real warnings.
  config.requireHttps = config.requireHttps === true;
  if (config.requireHttps && classifyServerUrl(config.serverUrl) === 'insecure-http') {
    const urlLabel = localOwnsKey(localResult.data, 'serverUrl') ? LOCAL_CONFIG_LABEL : BASE_CONFIG_LABEL;
    warnOncePerSession(sessionId, 'http-refused',
      `${urlLabel}: serverUrl ${config.serverUrl} is plain http and requireHttps is set — uploads are ` +
      'refused. Fix: use an https:// serverUrl, or remove requireHttps from log-hub.local.json', cwd);
    config.serverUrl = '';
  }
  return config;
}

// ---------------------------------------------------------------------------
// Telemetry directory resolution
// ---------------------------------------------------------------------------

/**
 * `<installed root>/<telemetryDir>`, or the default `.artisyn/ai_work_dir/telemetry` there. A
 * `telemetryDir` that fails the FR-20 check (UNC, outside the root) falls back to the default here
 * too, silently — `loadConfig` already warned about it.
 * @param {string|null} cwd
 * @param {Record<string, *>|null} config
 * @returns {string}
 */
function resolveTelemetryDir(cwd, config) {
  const root = resolveInstalledRoot(cwd);
  const check = checkTelemetryDir(config ? config.telemetryDir : '', root);
  if (check.ok && check.dir) return check.dir;
  return path.resolve(root, '.artisyn', 'ai_work_dir', 'telemetry');
}

// ---------------------------------------------------------------------------
// OTEL receiver: directory, port and numeric-key resolution
// ---------------------------------------------------------------------------

// Never-installed / probe-exhausted fallback for the loopback receiver port. The
// installer normally allocates a random port per project and writes it into both
// `log-hub.json` (`otelReceiverPort`) and `.claude/settings.local.json`'s endpoint URLs
// (older installs wrote them to `.claude/settings.json`);
// this value only applies when it never did. Mirrored (not imported — these files
// cannot require each other) in `otel-receiver.js` and the installer.
const OTEL_FALLBACK_PORT = 25317;

// Only loopback endpoints are ours; anything else means Claude Code is exporting
// somewhere we must not bind.
const OTEL_LOGS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/logs$/;
const OTEL_METRICS_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/metrics$/;
const OTEL_TRACES_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/traces$/;

/**
 * The OTEL directory for this project: always `<telemetryDir>/otel`.
 *
 * The project directory is the unit — there is no shared location, no machine-wide
 * mode and deliberately **no env override** (`ARTISYN_OTEL_DIR` exists only as the
 * transport twin of the receiver's `--dir` argv and is never an input here), so two
 * projects can never resolve to the same directory unless the user deliberately
 * points both `telemetryDir`s at one path.
 * @param {string|null} cwd
 * @param {Record<string, *>|null} config
 * @returns {string}
 */
function resolveOtelDir(cwd, config) {
  return path.join(resolveTelemetryDir(cwd, config), 'otel');
}

/**
 * Parse a loopback OTLP endpoint URL into its port.
 * @param {*} value
 * @param {RegExp} re
 * @returns {number|null} a valid 1-65535 port, or null
 */
function parseEndpointPort(value, re) {
  if (typeof value !== 'string') return null;
  const match = re.exec(value.trim());
  if (!match) return null;
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

/**
 * A configured port is usable only when it is a positive integer in range.
 * @param {*} value
 * @returns {number|null}
 */
function normalizeConfiguredPort(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < 1 || value > 65535) return null;
  return value;
}

/**
 * The legacy (per-project receiver) port, in precedence order:
 *  1. the port in `env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` — the authority, because
 *     binding anything else means receiving nothing;
 *  2. `config.otelReceiverPort`, when it is a positive integer;
 *  3. `OTEL_FALLBACK_PORT`.
 *
 * Emits at most one `warn` line per case when (1) and (2) disagree, and when the
 * metrics or traces endpoint names a different port than (1) — only one port is bound,
 * and logs win because they carry the events.
 * @param {Record<string, *>|null} config
 * @param {Record<string, *>} source - the env
 * @param {string|null} cwd
 * @param {boolean} warn
 * @returns {number}
 */
function resolveLegacyOtelPort(config, source, cwd, warn) {
  const endpointPort = parseEndpointPort(source.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
  const configPort = normalizeConfiguredPort(config ? config.otelReceiverPort : undefined);

  if (endpointPort !== null) {
    if (warn && configPort !== null && configPort !== endpointPort) {
      hookLog(HOOK_FILE, null, 'warn',
        `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT points at port ${endpointPort} but config "otelReceiverPort" is ` +
        `${configPort} — using ${endpointPort}, the port Claude Code actually exports to`, cwd);
    }
    const metricsPort = parseEndpointPort(source.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT, OTEL_METRICS_ENDPOINT_RE);
    if (warn && metricsPort !== null && metricsPort !== endpointPort) {
      hookLog(HOOK_FILE, null, 'warn',
        `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT points at port ${metricsPort} but the logs endpoint uses ` +
        `${endpointPort} — only one port is bound, so metrics will not be captured`, cwd);
    }
    const tracesPort = parseEndpointPort(source.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, OTEL_TRACES_ENDPOINT_RE);
    if (warn && tracesPort !== null && tracesPort !== endpointPort) {
      hookLog(HOOK_FILE, null, 'warn',
        `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT points at port ${tracesPort} but the logs endpoint uses ` +
        `${endpointPort} — only one port is bound, so traces will not be captured`, cwd);
    }
    return endpointPort;
  }

  if (configPort !== null) return configPort;
  return OTEL_FALLBACK_PORT;
}

/**
 * The user-scope (`<claudeConfigDir>/settings.json`) logs endpoint's loopback port, else the one in
 * `env` (a shell export or a Claude Code version that forwards it); `null` when neither names a
 * loopback port. Never throws.
 * @param {Record<string, *>} source - the env
 * @returns {number|null}
 */
function userScopeLogsEndpointPort(source) {
  let fromUser = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(claudeConfigDir(source), 'settings.json'), 'utf8'));
    const env = parsed && typeof parsed === 'object' && parsed.env && typeof parsed.env === 'object' ? parsed.env : null;
    if (env) fromUser = parseEndpointPort(env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
  } catch {
    // no or unreadable user settings — fall through to the env
  }
  if (fromUser !== null) return fromUser;
  return parseEndpointPort(source.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, OTEL_LOGS_ENDPOINT_RE);
}

/**
 * Resolve the loopback receiver this session talks to (DD-6, hook 2.30.0+):
 *
 *  - `~/.artisyn/otel/port.json` present → `{mode: 'shared', port}`: the per-OS-user receiver.
 *    A different loopback port in the user-scope logs endpoint is a cross-check only and writes one
 *    `warn` per session (key `port-mismatch`, shared with otel-endpoint-check.js's DD-14 warning).
 *  - `port.json` missing (the plugin auto-updated the scripts but the installer never ran) →
 *    `{mode: 'legacy', port}`: the pre-2.30.0 per-project receiver, port resolved exactly as
 *    before (see `resolveLegacyOtelPort`), plus one `warn` per session asking to run the
 *    installer. A missing-install fallback, not a toggle.
 *
 * Hook 4.0.0: `lifecycle-hook.js` runs `bootstrapUserState` (`user-state-bootstrap.js`) on
 * `SessionStart` right before this, so on a fresh home `port.json` normally exists by now and the
 * legacy branch is left for a bootstrap that failed (read-only home, no port within the budget).
 * This function itself is read-only: it never creates or rewrites `port.json`, and it never reads
 * `otelPortPin` — the pin counts only as rule 0 of the bootstrap's port choice for a home that has no
 * `port.json` yet (an existing one is re-pinned only by the installer).
 *
 * `opts.warn: false` resolves silently (a caller that only needs the port again).
 * @param {Record<string, *>|null} config
 * @param {Record<string, *>} [env] - defaults to `process.env`
 * @param {string|null} [cwd] - present solely so the warnings reach `hookLog`
 * @param {{ sessionId?: string|null, warn?: boolean, homeDir?: string }} [opts]
 * @returns {{ mode: 'shared'|'legacy', port: number }}
 */
function resolveOtelPort(config, env = process.env, cwd = null, opts = {}) {
  const source = env || {};
  const warn = opts.warn !== false;
  const sessionId = typeof opts.sessionId === 'string' && opts.sessionId ? opts.sessionId : null;
  const portFile = readPortFile(opts.homeDir ? { homeDir: opts.homeDir } : {});

  if (portFile) {
    const port = portFile.port;
    if (warn) {
      const userPort = userScopeLogsEndpointPort(source);
      if (userPort !== null && userPort !== port && claimSessionWarning(sessionId, 'port-mismatch', cwd)) {
        hookLog(HOOK_FILE, sessionId, 'warn',
          `otel port-mismatch: the user-scope OTEL_EXPORTER_OTLP_LOGS_ENDPOINT points at port ${userPort} but the ` +
          `shared receiver port (~/.artisyn/otel/port.json) is ${port} — re-run the log-hub installer "upgrade", ` +
          'then restart Claude Code', cwd);
      }
    }
    return { mode: 'shared', port };
  }

  if (warn && claimSessionWarning(sessionId, 'legacy-receiver', cwd)) {
    hookLog(HOOK_FILE, sessionId, 'warn',
      'otel: ~/.artisyn/otel/port.json is missing — using the per-project OTEL receiver; run the log-hub ' +
      'installer to enable the shared receiver', cwd);
  }
  return { mode: 'legacy', port: resolveLegacyOtelPort(config, source, cwd, warn) };
}

// The numeric otel keys for which `0` means "use the default". `otelReceiverPort` is
// deliberately absent: there `0` means "not yet allocated by the installer" and is
// resolved by `resolveOtelPort` instead.
const OTEL_ZERO_MEANS_DEFAULT_KEYS = [
  'otelReceiverIdleTimeoutMs',
  'otelReceiverMaxBodyKb',
  'otelRetentionDays',
];

/**
 * Resolve one of the numeric otel config keys, applying the "`0` means default" rule.
 * `matchesType` accepts `0` for every numeric key, so this is where the three keys for
 * which `0` is meaningless fall back to their documented default. Use this at every
 * consumer of `otelReceiverIdleTimeoutMs` / `otelReceiverMaxBodyKb` / `otelRetentionDays`;
 * do **not** use it for `otelReceiverPort` (see `resolveOtelPort`).
 * @param {Record<string, *>|null} config
 * @param {'otelReceiverIdleTimeoutMs'|'otelReceiverMaxBodyKb'|'otelRetentionDays'} key
 * @returns {number}
 */
function resolveOtelNumber(config, key) {
  const fallback = CONFIG_DEFAULTS[key];
  const value = config ? config[key] : undefined;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  return fallback;
}

// ---------------------------------------------------------------------------
// JSON formatting
// ---------------------------------------------------------------------------
function isCompactJson(config) {
  return !!(config && config.jsonCompact === true);
}

module.exports = {
  loadConfig,
  resolveTelemetryDir,
  resolveOtelDir,
  resolveOtelPort,
  resolveOtelNumber,
  isCompactJson,
  CONFIG_DEFAULTS,
  coerceConfigValue,
  OTEL_FALLBACK_PORT,
  OTEL_ZERO_MEANS_DEFAULT_KEYS,
};
