'use strict';
/**
 * Claude Code Hook helper — CLI tool-wrap name rules and constants (not a hook entry point).
 *
 * The shared part — the denylist, `validateToolName()`, `normalizeToolName()`, `denylistRole()`
 * and the capture constants — is the repo-local package `@loghub/tool-monitor`
 * (packages/tool-monitor/), the same code the server and the client run; the hook's build bundles
 * it (hook/scripts/build.js aliases `@loghub/*` to the package sources) and this module re-exports
 * it, so hook modules keep requiring `./tool-wrap-names`. Rules and rows:
 * docs/knowledgebase/algorithms/tool-monitor-name-validation.md.
 *
 * Below are the hook-only constants of the tool-wrap feature (shim pruning, breaker, config
 * refresh, upload cap, self-test marker) and `toolMentionRegex()`, used by the PowerShell
 * PreToolUse wrapper to decide whether a command mentions a monitored tool.
 */

// ---------------------------------------------------------------------------
// Shared with the server and client: @loghub/tool-monitor (DD-4)
// ---------------------------------------------------------------------------

const {
  TOOL_NAME_MAX,
  CAPTURE_LIMIT_BYTES,
  STDIN_CAPTURE_LIMIT_BYTES,
  MAX_MONITORED_TOOLS,
  TOOL_DENYLIST,
  normalizeToolName,
  denylistRole,
  validateToolName,
} = require('@loghub/tool-monitor');

// ---------------------------------------------------------------------------
// Hook-only constants (DD-22)
// ---------------------------------------------------------------------------

/** Cap on the assembled `tool-calls` upload file; past it the oldest calls' text is dropped. */
const UPLOAD_CAP_BYTES = 52428800;
/** Session dirs under `<workDir>/tool-wrap/` older than this are pruned at SessionStart. */
const SESSION_DIR_MAX_AGE_MS = 604800000;
/** Wrapper faults after which the global breaker trips. */
const BREAKER_GLOBAL_FAULTS = 3;
/** Throttle window of the UserPromptSubmit config refresh. */
const CONFIG_REFRESH_THROTTLE_MS = 60000;
/** Throttle state file of the UserPromptSubmit config refresh (under the work dir). */
const CONFIG_REFRESH_THROTTLE_FILE = 'tool-wrap-config.json';
/** What `tool-wrap-tee.js --self-test` prints on success. */
const SELF_TEST_OUTPUT = 'loghub-selftest-ok';
/** File name of the self-test shim in a session's shim dir (never a monitored tool). */
const SELF_TEST_SHIM_NAME = '__selftest';
/** Default of the config key `toolWrapConfigTimeoutMs`. */
const CONFIG_FETCH_TIMEOUT_MS_DEFAULT = 2000;
/**
 * Upper bound of the UserPromptSubmit config refresh fetch. The prompt hook must never hold
 * Claude up on a slow or hanging server, so this caps `toolWrapConfigTimeoutMs` on that path
 * (SessionStart still uses the configured value).
 */
const PROMPT_CONFIG_REFRESH_TIMEOUT_MS = 1000;
/** The only config response schema this hook understands (DD-3). */
const CONFIG_SCHEMA_VERSION = 1;

/**
 * Escape a string for literal use inside a RegExp.
 * @param {string} s
 * @returns {string}
 */
function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether a PowerShell command mentions `tool` as a command word (DD-14): preceded by the start,
 * whitespace, `;`, `|`, `&` or `(`, optionally followed by `.exe`, then whitespace or the end.
 * Case-insensitive.
 * @param {string} tool
 * @returns {RegExp}
 */
function toolMentionRegex(tool) {
  return new RegExp('(^|[\\s;|&(])' + escapeRegExp(tool) + '(\\.exe)?(\\s|$)', 'i');
}

module.exports = {
  TOOL_NAME_MAX,
  CAPTURE_LIMIT_BYTES,
  STDIN_CAPTURE_LIMIT_BYTES,
  MAX_MONITORED_TOOLS,
  TOOL_DENYLIST,
  normalizeToolName,
  denylistRole,
  validateToolName,
  UPLOAD_CAP_BYTES,
  SESSION_DIR_MAX_AGE_MS,
  BREAKER_GLOBAL_FAULTS,
  CONFIG_REFRESH_THROTTLE_MS,
  CONFIG_REFRESH_THROTTLE_FILE,
  SELF_TEST_OUTPUT,
  SELF_TEST_SHIM_NAME,
  CONFIG_FETCH_TIMEOUT_MS_DEFAULT,
  PROMPT_CONFIG_REFRESH_TIMEOUT_MS,
  CONFIG_SCHEMA_VERSION,
  escapeRegExp,
  toolMentionRegex,
};
