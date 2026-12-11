'use strict';
/**
 * Claude Code Hook helper — the user-level Claude Code OTEL settings (not a hook entry point itself).
 *
 * Hook 4.0.0: the only writer of the user-scope OTEL keys, `forward.json` and the DD-21 user-level
 * `SessionStart` entry. It is called by `user-state-bootstrap.js` in one of two modes:
 *
 *  - **session** (`applySessionUserSettings`, from `SessionStart`): writes the installer's full OTEL
 *    key set into `<claudeConfigDir>/settings.json` ONLY when no OTEL connection key is set there
 *    yet, no `forward.json` exists, no foreign collector is configured, the managed settings do not
 *    set the keys and the file is valid (FR-10.5). It backs the file up to `<settings>.artisyn-bak`
 *    and writes `forward.json` with `mode:'none'`. It never adds the DD-21 entry and never rewrites
 *    a present key. A foreign collector gets one `warn` naming the installer.
 *  - **installer** (`applyInstallerUserSettings`, from the installer through the bootstrap CLI):
 *    does what installers before 4.0.0 did in `install.ts` `applyUserOtelSettings` — `none` /
 *    `keep` / `proxy` / `replace` with the user's choice, the DD-21 entry for `proxy`, and the
 *    re-pointing of the endpoint keys Log Hub owns to the current shared port.
 *
 * The values are exactly the installer's (`otel-env.ts`), and the ownership rules exactly those of
 * `user-settings.ts` / `foreign-otel.ts`. Twins (keep identical): `artisyn-hooks-installer/src/
 * otel-env.ts`, `user-settings.ts` (ownership, shape check, DD-21 recognition — the installer keeps
 * them for uninstall and detection) and `foreign-otel.ts` (detection and the restore of uninstall).
 *
 * Node built-ins only. Nothing here throws to its caller: the two `apply*` functions report a
 * failure in their result.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { SIGNALS, SIGNAL_ENDPOINT_KEYS, SIGNAL_EXPORTER_KEYS, GENERIC_ENDPOINT_KEY, readManagedOtel } = require('./managed-settings');
const { claudeConfigDir } = require('./claude-config-dir');
const { FORWARD_MODES, stateFilePath, readForward, readRepos } = require('./user-state');

// ---------------------------------------------------------------------------
// The keys (twin of otel-env.ts)
// ---------------------------------------------------------------------------

/**
 * The base OTEL keys the installer writes. Twin: `otel-env.ts` `OTEL_ENV_KEYS`.
 * @param {number} port
 * @returns {Record<string, string>}
 */
function OTEL_ENV_KEYS(port) {
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_LOGS_EXPORTER: 'otlp',
    OTEL_METRICS_EXPORTER: 'otlp',
    OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_COMPRESSION: 'none',
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${port}/v1/logs`,
    OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `http://127.0.0.1:${port}/v1/metrics`,
    OTEL_LOG_TOOL_DETAILS: '1',
    OTEL_METRIC_EXPORT_INTERVAL: '10000',
  };
}

const OTEL_ENDPOINT_KEYS = ['OTEL_EXPORTER_OTLP_LOGS_ENDPOINT', 'OTEL_EXPORTER_OTLP_METRICS_ENDPOINT'];

/**
 * The opt-in trace keys. Twin: `otel-env.ts` `OTEL_TRACE_ENV_KEYS`.
 * @param {number} port
 * @returns {Record<string, string>}
 */
function OTEL_TRACE_ENV_KEYS(port) {
  return {
    CLAUDE_CODE_ENHANCED_TELEMETRY_BETA: '1',
    OTEL_TRACES_EXPORTER: 'otlp',
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: `http://127.0.0.1:${port}/v1/traces`,
  };
}

const OTEL_TRACE_ENDPOINT_KEY = 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT';

// ---------------------------------------------------------------------------
// Ownership (twin of user-settings.ts)
// ---------------------------------------------------------------------------

const OTEL_PORT_MIN = 25000;
const OTEL_PORT_MAX = 65535;

const OTEL_LOOPBACK_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/(?:logs|metrics|traces)$/;

const ALL_OTEL_ENDPOINT_KEYS = [...OTEL_ENDPOINT_KEYS, OTEL_TRACE_ENDPOINT_KEY];

const ALL_OTEL_EXPECTED_VALUES = { ...OTEL_ENV_KEYS(0), ...OTEL_TRACE_ENV_KEYS(0) };

/** @param {*} value @returns {boolean} */
function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** @param {string} key @returns {boolean} */
function isOtelEndpointKey(key) {
  return ALL_OTEL_ENDPOINT_KEYS.includes(key);
}

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/**
 * Whether `env[key]` holds a value Log Hub wrote (an endpoint: a loopback endpoint on a port in the
 * allocation range or in `ownedPorts`; any other key: exactly the installer's value while every
 * endpoint key of the same `env` is ours). Twin: `user-settings.ts`.
 * @param {string} key
 * @param {Record<string, *>} env
 * @param {Set<number>} ownedPorts
 * @returns {boolean}
 */
function isArtisynOwnedOtelValue(key, env, ownedPorts) {
  if (isOtelEndpointKey(key)) {
    const value = env[key];
    if (typeof value !== 'string') return false;
    const match = OTEL_LOOPBACK_ENDPOINT_RE.exec(value);
    if (!match) return false;
    const port = Number(match[1]);
    return (port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX) || ownedPorts.has(port);
  }
  const expected = ALL_OTEL_EXPECTED_VALUES[key];
  if (expected === undefined || env[key] !== expected) return false;
  return ALL_OTEL_ENDPOINT_KEYS.every(
    (endpointKey) => env[endpointKey] === undefined || isArtisynOwnedOtelValue(endpointKey, env, ownedPorts),
  );
}

/** @param {*} value @returns {string} */
function otelEndpointPortLabel(value) {
  const match = typeof value === 'string' ? OTEL_LOOPBACK_ENDPOINT_RE.exec(value) : null;
  return match ? match[1] : String(value);
}

/**
 * The per-key decision of an owned-key merge. Twin: `user-settings.ts` `mergeOwnedOtelKey`.
 * @param {Record<string, *>} env
 * @param {string} key
 * @param {string} desired
 * @param {Set<number>} ownedPorts
 * @returns {{ action: 'set'|'keep'|'unchanged', rewrite?: string }}
 */
function mergeOwnedOtelKey(env, key, desired, ownedPorts) {
  const present = hasOwn(env, key);
  if (isOtelEndpointKey(key)) {
    if (!present) return { action: 'set' };
    if (!isArtisynOwnedOtelValue(key, env, ownedPorts)) return { action: 'keep' };
    if (env[key] === desired) return { action: 'unchanged' };
    return { action: 'set', rewrite: `${key}: ${otelEndpointPortLabel(env[key])} → ${otelEndpointPortLabel(desired)}` };
  }
  if (!present) return { action: 'set' };
  return env[key] === desired ? { action: 'unchanged' } : { action: 'keep' };
}

/**
 * The owned-key merge of the user-scope `env`. Twin: `user-settings.ts` `mergeUserOtelEnv`. Pure.
 * @param {Record<string, *>} env
 * @param {Record<string, string>} desired
 * @param {Set<number>} ownedPorts
 * @param {string[]} [stripKeys]
 * @returns {{ env: Record<string, *>, rewritten: string[], kept: string[], stripped: string[] }}
 */
function mergeUserOtelEnv(env, desired, ownedPorts, stripKeys = []) {
  const next = { ...env };
  const rewritten = [];
  const kept = [];
  const stripped = [];
  for (const key of stripKeys) {
    if (hasOwn(env, key) && isArtisynOwnedOtelValue(key, env, ownedPorts)) {
      delete next[key];
      stripped.push(key);
    }
  }
  for (const [key, value] of Object.entries(desired)) {
    const decision = mergeOwnedOtelKey(env, key, value, ownedPorts);
    if (decision.action === 'set') {
      next[key] = value;
      if (decision.rewrite) rewritten.push(decision.rewrite);
    } else if (decision.action === 'keep') {
      kept.push(key);
    }
  }
  return { env: next, rewritten, kept, stripped };
}

// ---------------------------------------------------------------------------
// The user settings file (twin of user-settings.ts)
// ---------------------------------------------------------------------------

/**
 * `<claudeConfigDir>/settings.json` — `$CLAUDE_CONFIG_DIR` or `~/.claude`, resolved per call.
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
function userSettingsPath(env = process.env) {
  return path.join(claudeConfigDir(env), 'settings.json');
}

/**
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
function userSettingsLabel(env = process.env) {
  const custom = typeof env.CLAUDE_CONFIG_DIR === 'string' ? env.CLAUDE_CONFIG_DIR.trim() : '';
  return custom ? '$CLAUDE_CONFIG_DIR/settings.json' : '~/.claude/settings.json';
}

/** @param {string} settingsPath @returns {string} */
function userSettingsBackupPath(settingsPath) {
  return `${settingsPath}.artisyn-bak`;
}

/**
 * Read the user file. A missing file reads as `{}` (raw `null`); an unreadable file, malformed JSON
 * or a non-object root reads as `{ valid: false }`.
 * @param {string} settingsPath
 * @returns {{ valid: boolean, settingsPath: string, existing: Record<string, *>, raw: string|null }}
 */
function readUserSettings(settingsPath) {
  let raw;
  try {
    raw = fs.readFileSync(settingsPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return { valid: true, settingsPath, existing: {}, raw: null };
    return { valid: false, settingsPath, existing: {}, raw: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (!isPlainObject(parsed)) return { valid: false, settingsPath, existing: {}, raw };
  return { valid: true, settingsPath, existing: parsed, raw };
}

/**
 * The known keys whose wrong type makes Claude Code skip the whole file. Twin: `user-settings.ts`.
 * @param {Record<string, *>} settings
 * @returns {string[]}
 */
function validateUserSettingsShape(settings) {
  const problems = [];
  const env = settings.env;
  if (env !== undefined) {
    if (!isPlainObject(env)) {
      problems.push('"env" must be an object');
    } else {
      for (const [key, value] of Object.entries(env)) {
        if (typeof value !== 'string') problems.push(`"env.${key}" must be a string (got ${Array.isArray(value) ? 'array' : typeof value})`);
      }
    }
  }
  const hooks = settings.hooks;
  if (hooks !== undefined) {
    if (!isPlainObject(hooks)) {
      problems.push('"hooks" must be an object');
    } else {
      for (const [event, entries] of Object.entries(hooks)) {
        if (!Array.isArray(entries)) problems.push(`"hooks.${event}" must be an array`);
      }
    }
  }
  if (settings.otelHeadersHelper !== undefined && typeof settings.otelHeadersHelper !== 'string') {
    problems.push('"otelHeadersHelper" must be a string');
  }
  if (settings._artisynOtel !== undefined && !isPlainObject(settings._artisynOtel)) {
    problems.push('"_artisynOtel" must be an object');
  }
  return problems;
}

/**
 * Write `content` atomically (sibling tmp + rename), creating the parent dir. Throws on failure,
 * after removing the tmp file.
 * @param {string} file
 * @param {string} content
 */
function atomicWriteText(file, content) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* already gone */ }
    throw err;
  }
}

/**
 * Validate, back up (when the file existed) and atomically write the user file. Returns `false`
 * when the result equals what is on disk. Throws on a shape violation or an I/O failure — the
 * file is then untouched.
 * @param {{ settingsPath: string, raw: string|null }} read
 * @param {Record<string, *>} next
 * @returns {boolean}
 */
function writeUserSettings(read, next) {
  const problems = validateUserSettingsShape(next);
  if (problems.length > 0) throw new Error(`the merged settings would have values of the wrong type: ${problems.join('; ')}`);
  const serialized = JSON.stringify(next, null, 2) + '\n';
  if (read.raw !== null && serialized === read.raw) return false;
  if (read.raw === null && Object.keys(next).length === 0) return false;
  if (read.raw !== null) atomicWriteText(userSettingsBackupPath(read.settingsPath), read.raw);
  atomicWriteText(read.settingsPath, serialized);
  return true;
}

// ---------------------------------------------------------------------------
// The DD-21 user-level SessionStart entry (twin of user-settings.ts)
// ---------------------------------------------------------------------------

const USER_ENSURE_HOOK_MARKER = '.artisyn/otel/bin/otel-ensure-receiver.js';
const USER_ENSURE_HOOK_TIMEOUT_S = 5;

/** @param {*} command @returns {boolean} */
function isUserEnsureHookCommand(command) {
  return typeof command === 'string' && command.replace(/\\/g, '/').includes(USER_ENSURE_HOOK_MARKER);
}

/** @param {string} scriptPath @returns {string} */
function userEnsureHookCommand(scriptPath) {
  return `node "${scriptPath.replace(/\\/g, '/')}"`;
}

/** @param {*} hooks @returns {boolean} */
function hooksHaveUserEnsureHook(hooks) {
  if (!isPlainObject(hooks)) return false;
  for (const matcherEntries of Object.values(hooks)) {
    if (!Array.isArray(matcherEntries)) continue;
    for (const matcherEntry of matcherEntries) {
      const hooksArr = isPlainObject(matcherEntry) ? matcherEntry.hooks : undefined;
      if (!Array.isArray(hooksArr)) continue;
      if (hooksArr.some((hook) => isPlainObject(hook) && isUserEnsureHookCommand(hook.command))) return true;
    }
  }
  return false;
}

function hooksHaveExactCommand(hooks, command) {
  const entries = hooks.SessionStart;
  if (!Array.isArray(entries)) return false;
  let found = 0;
  for (const entry of entries) {
    const hooksArr = isPlainObject(entry) ? entry.hooks : undefined;
    if (!Array.isArray(hooksArr)) continue;
    for (const hook of hooksArr) {
      if (isPlainObject(hook) && isUserEnsureHookCommand(hook.command)) {
        if (hook.command !== command) return false;
        found++;
      }
    }
  }
  return found === 1 && Object.entries(hooks).every(([event, list]) =>
    event === 'SessionStart' || !hooksHaveUserEnsureHook({ [event]: list }));
}

/**
 * Remove only the DD-21 entries, pruning matcher/event entries left empty; `undefined` when the
 * block ends up empty. Twin: `user-settings.ts`.
 * @param {Record<string, *>} hooks
 * @returns {Record<string, *>|undefined}
 */
function removeUserEnsureHook(hooks) {
  const result = {};
  for (const [eventName, matcherEntries] of Object.entries(hooks)) {
    if (!Array.isArray(matcherEntries)) {
      result[eventName] = matcherEntries;
      continue;
    }
    const pruned = matcherEntries
      .map((matcherEntry) => {
        if (!isPlainObject(matcherEntry) || !Array.isArray(matcherEntry.hooks)) return matcherEntry;
        const kept = matcherEntry.hooks.filter((hook) => !(isPlainObject(hook) && isUserEnsureHookCommand(hook.command)));
        return { ...matcherEntry, hooks: kept };
      })
      .filter((matcherEntry) =>
        !isPlainObject(matcherEntry) || !Array.isArray(matcherEntry.hooks) || matcherEntry.hooks.length > 0);
    if (pruned.length > 0) result[eventName] = pruned;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * The settings with the DD-21 entry present (`want`) or absent. Pure. Twin: `user-settings.ts`.
 * @param {Record<string, *>} settings
 * @param {boolean} want
 * @param {string} scriptPath
 * @returns {Record<string, *>}
 */
function withUserEnsureHook(settings, want, scriptPath) {
  const hooks = settings.hooks;
  if (hooks !== undefined && !isPlainObject(hooks)) return settings;
  if (want && isPlainObject(hooks) && hooksHaveExactCommand(hooks, userEnsureHookCommand(scriptPath))) return settings;
  const next = { ...settings };
  const cleaned = isPlainObject(hooks) ? removeUserEnsureHook(hooks) : undefined;
  if (!want) {
    if (cleaned) next.hooks = cleaned;
    else delete next.hooks;
    return next;
  }
  const base = cleaned || {};
  const sessionStart = Array.isArray(base.SessionStart) ? base.SessionStart : [];
  next.hooks = {
    ...base,
    SessionStart: [
      ...sessionStart,
      { hooks: [{ type: 'command', command: userEnsureHookCommand(scriptPath), timeout: USER_ENSURE_HOOK_TIMEOUT_S }] },
    ],
  };
  return next;
}

// ---------------------------------------------------------------------------
// Foreign collector (twin of foreign-otel.ts)
// ---------------------------------------------------------------------------

const EXISTING_CHOICES = ['proxy', 'keep', 'replace'];
const SIGNAL_PATHS = { logs: 'logs', metrics: 'metrics', spans: 'traces' };
const SIGNAL_KEY_PARTS = { logs: 'LOGS', metrics: 'METRICS', spans: 'TRACES' };
const GENERIC_PROTOCOL_KEY = 'OTEL_EXPORTER_OTLP_PROTOCOL';
const GENERIC_HEADERS_KEY = 'OTEL_EXPORTER_OTLP_HEADERS';
const HEADERS_HELPER_KEY = 'otelHeadersHelper';

const signalKey = (signal, suffix) => `OTEL_EXPORTER_OTLP_${SIGNAL_KEY_PARTS[signal]}_${suffix}`;
const protocolKey = (signal) => signalKey(signal, 'PROTOCOL');
const headersKey = (signal) => signalKey(signal, 'HEADERS');

const CONNECTION_SUFFIXES = ['ENDPOINT', 'PROTOCOL', 'HEADERS', 'COMPRESSION', 'CERTIFICATE', 'CLIENT_KEY', 'CLIENT_CERTIFICATE', 'TIMEOUT'];
const FOREIGN_RELATED_KEYS = [
  ...CONNECTION_SUFFIXES.map((s) => `OTEL_EXPORTER_OTLP_${s}`),
  ...SIGNALS.flatMap((signal) => CONNECTION_SUFFIXES.map((s) => signalKey(signal, s))),
  ...SIGNALS.map((signal) => SIGNAL_EXPORTER_KEYS[signal]),
];

const TAKEOVER_KEYS = [
  GENERIC_ENDPOINT_KEY,
  GENERIC_PROTOCOL_KEY,
  ...SIGNALS.map((s) => SIGNAL_ENDPOINT_KEYS[s]),
  ...SIGNALS.map(protocolKey),
];
const HEADER_KEYS = [GENERIC_HEADERS_KEY, ...SIGNALS.map(headersKey)];

// The keys whose presence in the user scope means "an OTEL connection is configured there" (FR-10.5):
// the generic and every per-signal endpoint.
const CONNECTION_ENDPOINT_KEYS = [GENERIC_ENDPOINT_KEY, ...SIGNALS.map((s) => SIGNAL_ENDPOINT_KEYS[s])];

/** @param {string} key @returns {boolean} */
function isHeaderKey(key) {
  return key === HEADERS_HELPER_KEY || /_HEADERS$/.test(key);
}

const GENERIC_LOOPBACK_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/?$/;

function isOwned(key, env, ownedPorts) {
  if (key === GENERIC_ENDPOINT_KEY) {
    const match = typeof env[key] === 'string' ? GENERIC_LOOPBACK_RE.exec(env[key]) : null;
    if (!match) return false;
    const port = Number(match[1]);
    return (port >= OTEL_PORT_MIN && port <= OTEL_PORT_MAX) || ownedPorts.has(port);
  }
  if (!isArtisynOwnedOtelValue(key, env, ownedPorts)) return false;
  return isOtelEndpointKey(key) || env[GENERIC_ENDPOINT_KEY] === undefined || isOwned(GENERIC_ENDPOINT_KEY, env, ownedPorts);
}

const BACKED_UP_KEYS = new Set([...FOREIGN_RELATED_KEYS, ...Object.keys(ALL_OTEL_EXPECTED_VALUES)]);

function orderedEnv(env, order) {
  if (!order || order.length === 0) return env;
  const out = {};
  for (const key of order) if (hasOwn(env, key)) out[key] = env[key];
  for (const [key, value] of Object.entries(env)) if (!hasOwn(out, key)) out[key] = value;
  return out;
}

/**
 * A parsed `forward.json` normalised; `null` when absent or malformed. Twin: `foreign-otel.ts`.
 * @param {Record<string, *>|null} parsed
 * @returns {Record<string, *>|null}
 */
function toForwardFile(parsed) {
  if (!parsed) return null;
  const originalRaw = isPlainObject(parsed.original) ? parsed.original : {};
  const envRaw = isPlainObject(originalRaw.env) ? originalRaw.env : {};
  const env = {};
  for (const [k, v] of Object.entries(envRaw)) if (typeof v === 'string') env[k] = v;
  const original = { env };
  if (typeof originalRaw.otelHeadersHelper === 'string') original.otelHeadersHelper = originalRaw.otelHeadersHelper;
  if (Array.isArray(originalRaw.envOrder)) original.envOrder = originalRaw.envOrder.filter((k) => typeof k === 'string');
  const signals = {};
  const signalsRaw = isPlainObject(parsed.signals) ? parsed.signals : {};
  for (const signal of SIGNALS) {
    const entry = signalsRaw[signal];
    if (isPlainObject(entry) && typeof entry.endpoint === 'string') {
      signals[signal] = { endpoint: entry.endpoint, protocol: typeof entry.protocol === 'string' ? entry.protocol : 'http/json' };
    }
  }
  return {
    version: 1,
    mode: parsed.mode,
    fingerprint: typeof parsed.fingerprint === 'string' ? parsed.fingerprint : null,
    signals,
    original,
    savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
  };
}

const appliedMode = (stored) => !!stored && (stored.mode === 'proxy' || stored.mode === 'replace');

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

/** Twin: `foreign-otel.ts` `computeFingerprint`. */
function computeFingerprint(view, helper) {
  const canonical = Object.keys(view).sort().map((key) => {
    const { value, source } = view[key];
    return [key, source, isHeaderKey(key) ? sha256(value) : value];
  });
  return sha256(JSON.stringify({ keys: canonical, helper: helper === null ? null : sha256(helper) }));
}

const stringOf = (value) => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/**
 * Detect the foreign OTEL config of the user scope and the process env. Pure. Twin:
 * `foreign-otel.ts` `detectForeignOtel`.
 * @param {{ userSettings: Record<string, *>, processEnv: Record<string, string|undefined>,
 *   ownedPorts: Set<number>, stored: Record<string, *>|null }} input
 * @returns {{ present: boolean, signals: Array<Record<string, *>>, view: Record<string, {value: string, source: string}>,
 *   helper: string|null, fingerprint: string, original: Record<string, *>, reconstructed: boolean }}
 */
function detectForeignOtel(input) {
  const userEnv = isPlainObject(input.userSettings.env) ? input.userSettings.env : {};
  const stored = appliedMode(input.stored) ? input.stored : null;
  const view = {};

  for (const key of FOREIGN_RELATED_KEYS) {
    const userValue = stringOf(userEnv[key]);
    if (userValue !== undefined && !isOwned(key, userEnv, input.ownedPorts)) {
      view[key] = { value: userValue, source: 'user' };
      continue;
    }
    const original = stored ? stringOf(stored.original.env[key]) : undefined;
    if (original !== undefined) {
      view[key] = { value: original, source: 'user' };
      continue;
    }
    if (hasOwn(userEnv, key)) continue;
    const envValue = stringOf(input.processEnv[key]);
    if (envValue !== undefined && !isOwned(key, input.processEnv, input.ownedPorts)) {
      view[key] = { value: envValue, source: 'env' };
    }
  }
  const helper = stringOf(input.userSettings[HEADERS_HELPER_KEY])
    || (stored && stored.original.otelHeadersHelper !== undefined ? stored.original.otelHeadersHelper : null);

  const lookup = (key) => {
    if (view[key]) return view[key].value;
    const fromUser = stringOf(userEnv[key]);
    if (fromUser !== undefined) return fromUser;
    const fromEnv = stringOf(input.processEnv[key]);
    return fromEnv !== undefined ? fromEnv : null;
  };
  const signals = [];
  for (const signal of SIGNALS) {
    const perKey = SIGNAL_ENDPOINT_KEYS[signal];
    let endpoint = null;
    let source = 'user';
    const userPerKeyShadows = hasOwn(userEnv, perKey) && !(stored && isOwned(perKey, userEnv, input.ownedPorts));
    if (view[perKey]) {
      endpoint = view[perKey].value;
      source = view[perKey].source;
    } else if (!userPerKeyShadows && !stringOf(input.processEnv[perKey]) && view[GENERIC_ENDPOINT_KEY]) {
      endpoint = `${view[GENERIC_ENDPOINT_KEY].value.trim().replace(/\/+$/, '')}/v1/${SIGNAL_PATHS[signal]}`;
      source = view[GENERIC_ENDPOINT_KEY].source;
    }
    if (endpoint === null) continue;
    const exporter = lookup(SIGNAL_EXPORTER_KEYS[signal]);
    const perProtocol = lookup(protocolKey(signal));
    signals.push({
      signal,
      endpoint,
      source,
      protocol: perProtocol !== null ? perProtocol : lookup(GENERIC_PROTOCOL_KEY),
      headers: !!(view[headersKey(signal)] || view[GENERIC_HEADERS_KEY] || helper),
      exporter,
      exported: !!exporter && exporter.split(',').some((e) => e.trim().toLowerCase() === 'otlp'),
    });
  }

  const reconstructed = !!stored && !SIGNALS.some((s) => {
    const key = SIGNAL_ENDPOINT_KEYS[s];
    return stringOf(userEnv[key]) !== undefined && !isOwned(key, userEnv, input.ownedPorts);
  }) && !(stringOf(userEnv[GENERIC_ENDPOINT_KEY]) && !isOwned(GENERIC_ENDPOINT_KEY, userEnv, input.ownedPorts));
  let original;
  if (reconstructed && stored) {
    original = { env: { ...stored.original.env } };
    if (stored.original.otelHeadersHelper !== undefined) original.otelHeadersHelper = stored.original.otelHeadersHelper;
    if (stored.original.envOrder !== undefined) original.envOrder = [...stored.original.envOrder];
  } else {
    const env = {};
    for (const key of Object.keys(userEnv)) {
      if (!BACKED_UP_KEYS.has(key)) continue;
      const value = userEnv[key];
      if (typeof value !== 'string') continue;
      if ((isOtelEndpointKey(key) || key === GENERIC_ENDPOINT_KEY) && isOwned(key, userEnv, input.ownedPorts)) continue;
      env[key] = value;
    }
    original = { env, envOrder: Object.keys(userEnv) };
    const currentHelper = stringOf(input.userSettings[HEADERS_HELPER_KEY]);
    if (currentHelper !== undefined) original.otelHeadersHelper = currentHelper;
  }

  return {
    present: signals.length > 0,
    signals,
    view,
    helper,
    fingerprint: computeFingerprint(view, helper),
    original,
    reconstructed,
  };
}

/** @param {string|null} protocol @returns {boolean} */
function isIncompatibleProtocol(protocol) {
  const p = (protocol || '').trim().toLowerCase();
  return p === 'grpc' || p === 'http/protobuf';
}

/** The forwarded signals with a protocol the receiver cannot forward to (FR-D6). */
function incompatibleSignals(foreign) {
  return foreign.signals.filter((s) => s.exported && isIncompatibleProtocol(s.protocol));
}

/** The upstream of each forwarded signal, as detected. Twin: `foreign-otel.ts`. */
function detectedForwardSignals(foreign) {
  const out = {};
  for (const s of foreign.signals) {
    if (s.exported) out[s.signal] = { endpoint: s.endpoint, protocol: s.protocol || 'http/json' };
  }
  return out;
}

/** Twin: `foreign-otel.ts` `streamChangesLine`. */
function streamChangesLine(traces) {
  const keys = OTEL_ENV_KEYS(0);
  const added = [
    `OTEL_LOG_TOOL_DETAILS=${keys.OTEL_LOG_TOOL_DETAILS} (tool details in events)`,
    `OTEL_METRIC_EXPORT_INTERVAL=${keys.OTEL_METRIC_EXPORT_INTERVAL} ms`,
    ...(traces ? ['traces (CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1)'] : []),
  ];
  return `Log Hub adds to the exported stream: ${added.join(', ')}. Nothing is removed.`;
}

/** Twin: `foreign-otel.ts` `prepareTakeover`. Pure. */
function prepareTakeover(settings, mode, foreign, port) {
  const env = isPlainObject(settings.env) ? { ...settings.env } : {};
  const next = { ...settings };
  const removeKeys = mode === 'replace' ? [...TAKEOVER_KEYS, ...HEADER_KEYS] : [...TAKEOVER_KEYS];
  for (const key of removeKeys) {
    if (hasOwn(foreign.original.env, key) && env[key] === foreign.original.env[key]
      && env[key] !== ALL_OTEL_EXPECTED_VALUES[key]) {
      delete env[key];
    }
  }
  if (mode === 'replace' && foreign.original.otelHeadersHelper !== undefined && next[HEADERS_HELPER_KEY] === foreign.original.otelHeadersHelper) {
    delete next[HEADERS_HELPER_KEY];
  }
  if (mode === 'proxy') {
    for (const key of HEADER_KEYS) {
      const value = foreign.original.env[key];
      if (value !== undefined && !hasOwn(env, key)) env[key] = value;
    }
    if (foreign.original.otelHeadersHelper !== undefined && next[HEADERS_HELPER_KEY] === undefined) {
      next[HEADERS_HELPER_KEY] = foreign.original.otelHeadersHelper;
    }
  }
  next.env = env;

  const traceEndpoint = OTEL_TRACE_ENV_KEYS(port);
  const extraDesired = {};
  if (foreign.signals.some((s) => s.signal === 'spans')) {
    extraDesired.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = traceEndpoint.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT;
  }
  const keepKeys = new Set([...Object.keys(foreign.original.env), ...Object.keys(extraDesired)]);
  return { settings: next, extraDesired, keepKeys };
}

/** Twin: `foreign-otel.ts` `maskedPrevious`. */
function maskedPrevious(original) {
  const out = {};
  for (const [key, value] of Object.entries(original.env)) out[key] = isHeaderKey(key) ? 'set' : value;
  if (original.otelHeadersHelper !== undefined) out[HEADERS_HELPER_KEY] = original.otelHeadersHelper;
  return out;
}

/** Twin: `foreign-otel.ts` `buildArtisynOtelNote`. */
function buildArtisynOtelNote(mode, original, backupPath, traces) {
  const what = mode === 'proxy'
    ? 'Log Hub pointed the OTLP endpoints at its local receiver (127.0.0.1), which keeps forwarding everything to your collector unchanged; your header keys stay as they were.'
    : 'Log Hub replaced your OTLP collector: telemetry now goes only to its local receiver (127.0.0.1); your endpoint, protocol and header keys were removed.';
  return {
    note: `${what} ${streamChangesLine(traces)} "previous" lists the values before the change (header values masked); ` +
      'the full backup is the "backup" file. Uninstalling Log Hub from the last repository restores them.',
    mode,
    previous: maskedPrevious(original),
    backup: backupPath,
  };
}

/** Twin: `foreign-otel.ts` `restoreUserOtel` (used here for a switch from proxy/replace to keep). */
function restoreUserOtel(settings, stored, ownedPorts) {
  const next = { ...settings };
  const removed = [];
  const restored = [];
  if (isPlainObject(settings.env)) {
    const asRead = settings.env;
    const env = { ...asRead };
    for (const key of Object.keys(ALL_OTEL_EXPECTED_VALUES)) {
      if (hasOwn(asRead, key) && isOwned(key, asRead, ownedPorts)) {
        delete env[key];
        removed.push(key);
      }
    }
    let restoredEnv = env;
    if (appliedMode(stored)) {
      for (const [key, value] of Object.entries(stored.original.env)) {
        env[key] = value;
        restored.push(key);
      }
      restoredEnv = orderedEnv(env, stored.original.envOrder);
    }
    if (Object.keys(restoredEnv).length > 0) next.env = restoredEnv;
    else delete next.env;
  } else if (appliedMode(stored) && Object.keys(stored.original.env).length > 0 && settings.env === undefined) {
    next.env = { ...stored.original.env };
    restored.push(...Object.keys(stored.original.env));
  }
  if (appliedMode(stored) && stored.original.otelHeadersHelper !== undefined) {
    next[HEADERS_HELPER_KEY] = stored.original.otelHeadersHelper;
    restored.push(HEADERS_HELPER_KEY);
  }
  delete next._artisynOtel;
  return { settings: next, removed, restored };
}

/**
 * Write `forward.json` atomically (throws on failure). Twin: `foreign-otel.ts` `writeForwardFile`.
 * @param {{ mode: string, fingerprint: string|null, signals: Record<string, *>, original: Record<string, *> }} value
 * @param {{ homeDir?: string, stateDir?: string }} [stateOpts]
 */
function writeForwardFile(value, stateOpts = {}) {
  const file = { version: 1, ...value, savedAt: new Date().toISOString() };
  atomicWriteText(stateFilePath('forward', stateOpts), JSON.stringify(file, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Session mode (FR-10.5)
// ---------------------------------------------------------------------------

/** `forward.json` modes under which a session may still fill a profile that has no OTEL keys. */
const WRITABLE_FORWARD_MODES = ['none', 'proxy', 'replace'];

/**
 * The session-mode decision on the user OTEL keys (FR-10.5). Pure; first match wins:
 *   1. the file is not valid JSON or has a wrong-typed known key      → `invalid-json`
 *   2. `forward.json` says `keep` (the user kept their own collector),
 *      or it exists but cannot be read                                 → `already-set`
 *   3. a foreign collector is configured (user scope or process env)   → `foreign`
 *   4. an OTEL connection key (an endpoint) is set in the user scope   → `already-set`
 *   5. the managed settings set the OTEL keys                          → `managed`
 *   6. otherwise                                                       → `write`
 * Hook 4.3.1: decided per Claude Code config dir. `forward.json` lives in the OS home and is shared by
 * every `CLAUDE_CONFIG_DIR` profile, so its mere presence no longer blocks the write — before, only
 * the first profile ever got the keys and sessions of the other profiles sent no OTEL at all.
 * `forwardMode`: the mode of `forward.json`, `null` without the file, `'unreadable'` for a file
 * that exists but does not parse. `managed` may be a function, so the (slower) managed-settings read
 * happens only when it decides.
 * @param {{ valid: boolean, forwardMode: string|null, foreignPresent: boolean,
 *   hasConnectionKey: boolean, managed: boolean|(() => boolean) }} input
 * @returns {'write'|'invalid-json'|'already-set'|'foreign'|'managed'}
 */
function decideSessionSettingsWrite(input) {
  if (!input.valid) return 'invalid-json';
  if (input.forwardMode !== null && input.forwardMode !== undefined && !WRITABLE_FORWARD_MODES.includes(input.forwardMode)) {
    return 'already-set';
  }
  if (input.foreignPresent) return 'foreign';
  if (input.hasConnectionKey) return 'already-set';
  const managed = typeof input.managed === 'function' ? input.managed() : input.managed;
  if (managed) return 'managed';
  return 'write';
}

/**
 * Whether the user `env` sets any OTEL connection (endpoint) key.
 * @param {Record<string, *>} userEnv
 * @returns {boolean}
 */
function hasConnectionKey(userEnv) {
  return CONNECTION_ENDPOINT_KEYS.some((key) => stringOf(userEnv[key]) !== undefined);
}

/** Whether the managed settings pin or disable any OTEL signal. Never throws. */
function managedSetsOtel(env, homeDir) {
  try {
    const managed = readManagedOtel({ env, homeDir });
    return managed.pinnedSignals.length > 0 || managed.disabledSignals.length > 0;
  } catch {
    return false;
  }
}

/**
 * Session mode: write the OTEL keys into the user settings only under the FR-10.5 conditions.
 * @param {{ port: number, traces: boolean, env?: Record<string, string|undefined>,
 *   homeDir?: string, ownedPorts?: Set<number> }} opts
 * @returns {{ written: boolean, reason?: 'foreign'|'managed'|'invalid-json'|'already-set',
 *   created: string[], message?: string, error?: string, label: string }}
 */
function applySessionUserSettings(opts) {
  const env = opts.env || process.env;
  const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
  const label = userSettingsLabel(env);
  const created = [];
  try {
    const read = readUserSettings(userSettingsPath(env));
    const valid = read.valid && validateUserSettingsShape(read.existing).length === 0;
    const userEnv = valid && isPlainObject(read.existing.env) ? read.existing.env : {};
    const ownedPorts = opts.ownedPorts || new Set([opts.port]);
    const forwardPresent = fs.existsSync(stateFilePath('forward', stateOpts));
    const forward = forwardPresent ? readForward(stateOpts) : null;
    const forwardMode = forwardPresent ? (forward ? forward.mode : 'unreadable') : null;
    const foreign = valid
      ? detectForeignOtel({ userSettings: read.existing, processEnv: env, ownedPorts, stored: null })
      : { present: false };
    const decision = decideSessionSettingsWrite({
      valid,
      forwardMode,
      foreignPresent: foreign.present,
      hasConnectionKey: hasConnectionKey(userEnv),
      managed: () => managedSetsOtel(env, opts.homeDir),
    });
    if (decision === 'invalid-json') {
      return {
        written: false, reason: 'invalid-json', created, label,
        message: `${label} is not valid JSON or has a value of the wrong type, so the Log Hub OTEL keys were not written — ` +
          'fix the file (Claude Code skips it as it is), then start a new session',
      };
    }
    if (decision === 'foreign') {
      return {
        written: false, reason: 'foreign', created, label,
        message: `an OTEL collector of your own is configured for Claude Code, so ${label} was left untouched and the ` +
          'Log Hub OTEL tabs get no data — run the log-hub installer to choose proxy / keep / replace',
      };
    }
    if (decision !== 'write') return { written: false, reason: decision, created, label };

    const desired = opts.traces ? { ...OTEL_ENV_KEYS(opts.port), ...OTEL_TRACE_ENV_KEYS(opts.port) } : OTEL_ENV_KEYS(opts.port);
    const merged = mergeUserOtelEnv(userEnv, desired, ownedPorts);
    const next = { ...read.existing, env: merged.env };
    const written = writeUserSettings(read, next);
    if (written) created.push('user-settings');
    // `forward.json` is shared by every profile: an existing one (another profile's `none`, or the
    // installer's `proxy` / `replace` with the user's original collector keys) is never overwritten.
    if (forwardPresent) {
      return {
        written, created, label,
        message: `OTEL keys written to ${label} (receiver 127.0.0.1:${opts.port})` +
          (read.raw !== null ? `, previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : '') +
          ' — they take effect from the next Claude Code session',
      };
    }
    try {
      writeForwardFile({ mode: 'none', fingerprint: null, signals: {}, original: { env: {} } }, stateOpts);
      created.push('forward.json');
    } catch (err) {
      return { written, created, label, error: `could not write forward.json: ${err && err.message ? err.message : String(err)}` };
    }
    return {
      written, created, label,
      message: `OTEL keys written to ${label} (receiver 127.0.0.1:${opts.port})` +
        (read.raw !== null ? `, previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : '') +
        ' — they take effect from the next Claude Code session',
    };
  } catch (err) {
    return { written: false, created, label, error: err && err.message ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// Installer mode (proxy / keep / replace, DD-21, re-pin of owned keys)
// ---------------------------------------------------------------------------

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The plan for the user scope in installer mode, from the installer's explicit choice. Without a
 * choice for a present foreign collector: the stored choice when the fingerprint still matches,
 * else `keep` (as a non-interactive installer run). Pure.
 * @param {{ managed: boolean, foreign: Record<string, *>, stored: Record<string, *>|null,
 *   otelExisting?: string, signals?: Record<string, *> }} input
 * @returns {{ kind: string, foreign?: Record<string, *>, stored: Record<string, *>|null, signals?: Record<string, *>, note?: string }}
 */
function resolveInstallerPlan(input) {
  const { foreign, stored } = input;
  if (input.managed) return { kind: 'managed', stored };
  if (!foreign.present) return { kind: 'none', stored };
  const storedMatches = !!stored && stored.fingerprint === foreign.fingerprint && EXISTING_CHOICES.includes(stored.mode);
  let choice;
  let signals = null;
  if (EXISTING_CHOICES.includes(input.otelExisting)) {
    choice = input.otelExisting;
  } else if (storedMatches) {
    choice = stored.mode;
    if (choice === 'proxy') signals = stored.signals;
  } else {
    return { kind: 'keep', foreign, stored };
  }
  if (choice === 'proxy' && isPlainObject(input.signals)) signals = input.signals;
  let note;
  if (choice === 'proxy' && signals === null) {
    signals = detectedForwardSignals(foreign);
    const incompatible = incompatibleSignals(foreign);
    if (incompatible.length > 0) {
      const protocols = [...new Set(incompatible.map((s) => s.protocol))].join(', ');
      note = `Your collector is configured with ${protocols}; the Log Hub receiver can forward only to an OTLP/HTTP (JSON) endpoint — ` +
        'kept it untouched. Re-run the installer in a terminal to give its OTLP/HTTP URL, or use --otel-existing=replace.';
      choice = 'keep';
    }
  }
  if (choice === 'keep') return { kind: 'keep', foreign, stored, note };
  return { kind: choice, foreign, stored, signals: choice === 'proxy' ? signals || {} : {} };
}

/**
 * The `forward.json` the plan needs, or `null` when the stored one already says it (or must be
 * kept). Twin: `install.ts` `writeForwardForPlan`. Pure.
 */
function forwardForPlan(plan) {
  if (plan.kind === 'managed') return null;
  const stored = plan.stored;
  let next;
  if (plan.kind === 'none') {
    if (!stored || stored.mode === 'none') return null;
    if (stored.mode === 'proxy' || stored.mode === 'replace') return null;
    next = { mode: 'none', fingerprint: null, signals: {}, original: { env: {} } };
  } else if (plan.kind === 'keep') {
    next = { mode: 'keep', fingerprint: plan.foreign.fingerprint, signals: {}, original: { env: {} } };
  } else {
    next = { mode: plan.kind, fingerprint: plan.foreign.fingerprint, signals: plan.signals, original: plan.foreign.original };
  }
  if (stored && stored.mode === next.mode && stored.fingerprint === next.fingerprint
    && sameJson(stored.signals, next.signals) && sameJson(stored.original, next.original)) {
    return null;
  }
  return next;
}

/**
 * Installer mode: the user-scope OTEL settings as the installer wrote them before 4.0.0
 * (`install.ts` `applyUserOtelSettings`), with the user's choice passed in.
 * @param {{ port: number, ownedPorts: Set<number>, otelExisting?: string, signals?: Record<string, *>,
 *   env?: Record<string, string|undefined>, homeDir?: string }} opts
 * @returns {{ written: boolean, reason?: 'managed'|'invalid-json'|'already-set'|'foreign',
 *   created: string[], upgraded: string[], notes: string[], error?: string, label: string, mode?: string }}
 */
function applyInstallerUserSettings(opts) {
  const env = opts.env || process.env;
  const stateOpts = opts.homeDir ? { homeDir: opts.homeDir } : {};
  const label = userSettingsLabel(env);
  const created = [];
  const upgraded = [];
  const notes = [];
  const ownedPorts = opts.ownedPorts;
  try {
    const read = readUserSettings(userSettingsPath(env));
    if (!read.valid) {
      return { written: false, reason: 'invalid-json', created, upgraded, notes, label,
        error: `${label} is not valid JSON - fix it and re-run. Nothing was written to it.` };
    }
    const problems = validateUserSettingsShape(read.existing);
    if (problems.length > 0) {
      return { written: false, reason: 'invalid-json', created, upgraded, notes, label,
        error: `${label} has values of the wrong type, so Claude Code skips the whole file: ${problems.join('; ')}. Fix the file and re-run the installer.` };
    }
    const stored = toForwardFile(readForward(stateOpts));
    const foreign = detectForeignOtel({ userSettings: read.existing, processEnv: env, ownedPorts, stored });
    const plan = resolveInstallerPlan({
      managed: managedSetsOtel(env, opts.homeDir),
      foreign,
      stored,
      otelExisting: opts.otelExisting,
      signals: opts.signals,
    });
    if (plan.note) notes.push(plan.note);
    if (plan.kind === 'managed') {
      notes.push(`OTEL is managed by your organization — OTEL tabs are unavailable, everything else works (nothing was written to ${label}).`);
      return { written: false, reason: 'managed', created, upgraded, notes, label, mode: 'managed' };
    }

    const ensureScript = path.join(stateFilePath('binDir', stateOpts), 'otel-ensure-receiver.js');
    const envOf = (settings) => (isPlainObject(settings.env) ? settings.env : {});
    const hadDd21 = hooksHaveUserEnsureHook(read.existing.hooks);

    const forward = forwardForPlan(plan);
    if (forward) {
      const existed = !!stored;
      writeForwardFile(forward, stateOpts);
      (existed ? upgraded : created).push('forward.json');
    }

    let next;
    let merged = null;
    if (plan.kind === 'keep') {
      next = read.existing;
      if (plan.foreign.reconstructed) {
        next = restoreUserOtel(next, plan.stored, ownedPorts).settings;
        notes.push(`Restored your OTEL collector settings in ${label} from the Log Hub backup.`);
      } else if (next._artisynOtel !== undefined) {
        next = { ...next };
        delete next._artisynOtel;
      }
      next = withUserEnsureHook(next, false, ensureScript);
    } else {
      const anyTraces = readRepos(stateOpts).repos.some((r) => r.traces === true);
      let base = read.existing;
      let extraDesired = {};
      let keepKeys = new Set();
      if (plan.kind === 'proxy' || plan.kind === 'replace') {
        const prepared = prepareTakeover(read.existing, plan.kind, plan.foreign, opts.port);
        base = prepared.settings;
        extraDesired = prepared.extraDesired;
        keepKeys = prepared.keepKeys;
      }
      const desired = {
        ...(anyTraces ? { ...OTEL_ENV_KEYS(opts.port), ...OTEL_TRACE_ENV_KEYS(opts.port) } : OTEL_ENV_KEYS(opts.port)),
        ...extraDesired,
      };
      const stripKeys = (anyTraces ? [] : Object.keys(OTEL_TRACE_ENV_KEYS(opts.port))).filter((k) => !keepKeys.has(k) && !(k in desired));
      merged = mergeUserOtelEnv(envOf(base), desired, ownedPorts, stripKeys);
      next = { ...base, env: merged.env };
      const appliedStoredMode = plan.kind === 'none' && plan.stored
        && (plan.stored.mode === 'proxy' || plan.stored.mode === 'replace') ? plan.stored.mode : null;
      if (plan.kind === 'proxy' || plan.kind === 'replace') {
        next._artisynOtel = buildArtisynOtelNote(plan.kind, plan.foreign.original, stateFilePath('forward', stateOpts), anyTraces);
      } else if (appliedStoredMode === null) {
        delete next._artisynOtel;
      }
      next = withUserEnsureHook(next, plan.kind === 'proxy' || appliedStoredMode === 'proxy', ensureScript);
    }

    const hadOwnedEndpoint = ALL_OTEL_ENDPOINT_KEYS.some((k) => isArtisynOwnedOtelValue(k, envOf(read.existing), ownedPorts));
    const written = writeUserSettings(read, next);
    const backupNote = read.raw !== null ? `; previous content saved to ${userSettingsBackupPath(read.settingsPath)}` : '';
    if (written && plan.kind === 'keep') {
      upgraded.push('user-settings');
      notes.push(`Updated ${label}${backupNote}`);
    } else if (written) {
      (hadOwnedEndpoint ? upgraded : created).push('user-settings');
      notes.push(`OTEL export configured in ${label} (receiver 127.0.0.1:${opts.port})${backupNote}`);
    }
    if (!hadDd21 && hooksHaveUserEnsureHook(next.hooks)) created.push('dd21');
    if (plan.kind === 'proxy') {
      const forwarded = Object.keys(plan.signals);
      notes.push(
        `Existing OTEL collector: proxy — the Log Hub receiver forwards ${forwarded.length > 0 ? forwarded.join(', ') : 'no signal (none was exported)'} to it unchanged. ` +
        `Backup of your original keys: ${stateFilePath('forward', stateOpts)}; a user-level SessionStart hook keeps the receiver running for every project.`,
      );
    } else if (plan.kind === 'replace') {
      notes.push(`Existing OTEL collector: replace — telemetry now goes only to Log Hub. Backup of your original keys: ${stateFilePath('forward', stateOpts)}.`);
    } else if (plan.kind === 'keep') {
      notes.push('Existing OTEL collector: kept untouched — the Log Hub OTEL tabs will not work. Re-run with --otel-existing=proxy or --otel-existing=replace to change that.');
    }
    if (merged) {
      if (merged.rewritten.length > 0) notes.push(`Note: rewrote stale Artisyn OTEL endpoints in ${label} (${merged.rewritten.join(', ')}).`);
      if (merged.stripped.length > 0) notes.push(`Note: no installed repo exports traces — removed the Artisyn trace env keys from ${label} (${merged.stripped.join(', ')}).`);
      if (merged.kept.length > 0) {
        notes.push(`Note: kept your existing ${label} env values for ${merged.kept.join(', ')} — ` +
          'remove them and re-run the installer if you want the Artisyn OTEL defaults instead.');
      }
    }
    return {
      written, created, upgraded, notes, label, mode: plan.kind,
      ...(plan.kind === 'keep' ? { reason: 'foreign' } : (!written ? { reason: 'already-set' } : {})),
    };
  } catch (err) {
    return { written: false, created, upgraded, notes, label, error: err && err.message ? err.message : String(err) };
  }
}

module.exports = {
  OTEL_ENV_KEYS,
  OTEL_TRACE_ENV_KEYS,
  OTEL_ENDPOINT_KEYS,
  OTEL_TRACE_ENDPOINT_KEY,
  OTEL_PORT_MIN,
  OTEL_PORT_MAX,
  OTEL_LOOPBACK_ENDPOINT_RE,
  ALL_OTEL_ENDPOINT_KEYS,
  EXISTING_CHOICES,
  FORWARD_MODES,
  isArtisynOwnedOtelValue,
  mergeUserOtelEnv,
  userSettingsPath,
  userSettingsLabel,
  userSettingsBackupPath,
  readUserSettings,
  validateUserSettingsShape,
  withUserEnsureHook,
  hooksHaveUserEnsureHook,
  toForwardFile,
  detectForeignOtel,
  hasConnectionKey,
  decideSessionSettingsWrite,
  resolveInstallerPlan,
  forwardForPlan,
  applySessionUserSettings,
  applyInstallerUserSettings,
};
