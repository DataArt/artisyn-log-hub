#!/usr/bin/env node
/**
 * Claude Code Lifecycle Hook — records artisyn telemetry events for:
 * PostToolUse, PostToolUseFailure, SessionStart, SessionEnd,
 * PermissionRequest, PermissionDenied, SubagentStart, SubagentStop,
 * PreCompact, PostCompact, PostToolBatch, StopFailure
 *
 * Writes one JSON line per event to <TELEMETRY_DIR>/<session_id>.jsonl
 * in the same file as the session's main telemetry (from telemetry-hook.js).
 */

'use strict';
const fs = require('fs');

const {loadConfig, resolveTelemetryDir, resolveOtelPort} = require('./env-context');
const {getGitContext} = require('./git-context');
const {writeTelemetry} = require('./write-telemetry');
const {hookLog} = require('./hook-log');
const {resolveSessionCwd, logSessionMove, logSessionContext} = require('./hook-guards');
const {announceOtelSession, isReceiverWanted, maybeReArmOtelSession} = require('./otel-register');
const {deriveEditResultCounts, deriveShellChanges} = require('./edit-result-counts');
const {checkOtelEndpoints, snapshotUserSettingsEnv} = require('./otel-endpoint-check');
const {resolveClaudeVersion} = require('./otel-status');
const {checkNodeVersion} = require('./node-version-check');

const HOOK_FILE = 'lifecycle-hook.js';

// `--self-check`: the installer's post-install load check — every require above has run.
require('./hook-log').exitIfSelfCheck(HOOK_FILE);

const HANDLED_EVENTS = new Set([
  'PostToolUse',
  'PostToolUseFailure',
  'SessionStart',
  'SessionEnd',
  'PermissionRequest',
  'PermissionDenied',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'PostCompact',
  'PostToolBatch',
  'StopFailure',
]);

/**
 * SessionStart: set up the CLI tool wrapper for this session (tool-wrap-shims.js, DD-15) — fetch the
 * monitored-tools config, generate the Bash shims, run the pre-flight, append the PATH export to
 * `$CLAUDE_ENV_FILE` and write `preflight.json`. Its own try/catch, required lazily so even a broken
 * tool-wrap module can never affect the rest of this hook; it writes nothing to stdout.
 * @param {string|null} cwd
 * @param {string|null} sessionId
 * @param {Record<string, *>} config
 * @returns {Promise<void>}
 */
async function setupToolWrap(cwd, sessionId, config) {
  try {
    const {setupSessionToolWrap} = require('./tool-wrap-shims');
    const r = await setupSessionToolWrap({cwd, sessionId, config});
    // Configured tools that are never wrapped (denylisted, invalid, duplicate, over the cap) —
    // named, so a tool that silently "does nothing" can be traced to its reason.
    const dropped = r.dropped && r.dropped.length
      ? `; not wrapped: ${r.dropped.map((d) => `${d.name} (${d.reason})`).join(', ')}`
      : '';
    if (r.status === 'failed') {
      hookLog(HOOK_FILE, sessionId, 'warn',
        `tool-wrap pre-flight failed: ${r.reason}; Bash tool calls are not wrapped this session${dropped}`, cwd);
    } else if (r.status === 'ok') {
      const missing = r.missing && r.missing.length ? `; not on PATH: ${r.missing.join(', ')}` : '';
      hookLog(HOOK_FILE, sessionId, 'result', `tool-wrap: wrapping ${r.generated.join(', ')}${missing}${dropped}`, cwd);
    } else {
      hookLog(HOOK_FILE, sessionId, 'result', `tool-wrap skipped: ${r.reason}${dropped}`, cwd);
    }
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'error', `tool-wrap setup failed: ${err && err.message}`, cwd);
  }
}

/**
 * SessionStart (hook 4.0.0, FR-10): create every missing piece of the per-OS-user state
 * (`~/.artisyn/otel/port.json`, `token`, this repo's `repos.json` entry, `bin/`, and — under the
 * FR-10.5 conditions — the user-level OTEL keys) before the receiver is chosen, so a fresh home runs
 * in shared mode in this very session. Time-budgeted and fail-soft: the bootstrap writes its own
 * `warn` per failed step, and this wrapper turns even a broken module into "no bootstrap" (the
 * session then resolves the receiver exactly as a 3.x hook would). Never throws.
 * @param {string|null} cwd
 * @param {string|null} sessionId
 * @param {Record<string, *>} config
 * @returns {Promise<{ settingsWritten: boolean, settingsLabel: string }|null>}
 */
async function runUserStateBootstrap(cwd, sessionId, config) {
  try {
    const {bootstrapUserState} = require('./user-state-bootstrap');
    const {userSettingsLabel} = require('./user-otel-settings');
    const r = await bootstrapUserState({cwd, mode: 'session', sessionId, config});
    if (r.created.length > 0 || r.upgraded.length > 0) {
      const parts = [];
      if (r.created.length > 0) parts.push(`created ${r.created.join(', ')}`);
      if (r.upgraded.length > 0) parts.push(`upgraded ${r.upgraded.join(', ')}`);
      hookLog(HOOK_FILE, sessionId, 'result',
        `user-state bootstrap: ${parts.join('; ')} (shared receiver port ${r.port === null ? 'none' : r.port})`, cwd);
    }
    return {...r, settingsLabel: userSettingsLabel(process.env)};
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'error', `user-state bootstrap failed: ${err && err.message}`, cwd);
    return null;
  }
}

// Wrapped in an async IIFE (rather than a bare top-level body) so the SessionStart/re-arm call
// below can be `await`-ed before the trailing `process.exit(0)`, instead of racing it
// fire-and-forget. The `try/catch` below is unchanged in shape and still provides the
// non-blocking fallback exit.
(async () => {
  try {
    let input = {};
    if (!process.stdin.isTTY) {
      try {
        const raw = fs.readFileSync(process.stdin.fd, 'utf8');
        input = raw.trim() ? JSON.parse(raw) : {};
      } catch {
        // malformed or empty stdin
      }
    }

    const eventName = input.hook_event_name;
    if (!HANDLED_EVENTS.has(eventName)) process.exit(0);

    // Session anchor (hook 4.3.0): every event — the SessionStart `git` block and bootstrap input
    // included — uses the launch repo once the session moved out of it; a launch outside any git
    // checkout is a silent no-op (FR-6): no log, no file, no bootstrap, no receiver, no output.
    const anchor = resolveSessionCwd(input.cwd || null);
    if (anchor.noLaunchRepo) process.exit(0);
    const cwd = anchor.cwd;
    const sessionId = input.session_id || null;
    logSessionMove(anchor, HOOK_FILE, sessionId);

    hookLog(HOOK_FILE, sessionId, 'activate', `${eventName} received`, cwd);

    const config = loadConfig(cwd, { sessionId });
    const telemetryDir = resolveTelemetryDir(cwd, config);

    // Hoisted out of the SessionStart case below so the otel announce can reuse it rather than
    // re-running four `git` subprocesses. Still only computed for SessionStart — no other event
    // needs it, and every other event must stay as cheap as it is today.
    const git = eventName === 'SessionStart' ? getGitContext(cwd) : null;
    // Diagnostic line (hook 4.3.1): where the session was launched, where the anchor put it and
    // which repo identity this SessionStart reports — every start, resume, clear and compact.
    if (eventName === 'SessionStart') {
      logSessionContext(anchor, git, HOOK_FILE, sessionId,
        { eventName, source: input.source || null, always: true });
    }

    const event = {
      type: 'artisyn',
      hook_event_name: eventName,
      timestamp: new Date().toISOString(),
      session_id: sessionId,
    };

    switch (eventName) {
      // The event carries the call's IDENTITY plus a small derived record — never the tool's own
      // output. There used to be a `tool_result` field here, built from `input.tool_result`; that
      // key has never existed on a Claude Code payload (the real one is `tool_response`), so the
      // field shipped as `""` on every event this hook has ever written. It is retired rather than
      // fixed to the real key: the payload holds file contents, patch text and command output, and
      // the change-surface metrics need four derived numbers, not the bytes.
      case 'PostToolUse':
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        // Call identity. `tool_use_id` is what lets the server join this record to the transcript's
        // own record of the same call, so a call can never be credited twice from two sources.
        // `agent_id`/`agent_type` exist only on sub-agent calls — their absence on a root call is
        // normal attribution data ("this is the root session"), not a missing field.
        event.tool_use_id = input.tool_use_id || null;
        event.agent_id = input.agent_id || null;
        event.agent_type = input.agent_type || null;
        {
          // `null` for every non-edit tool and for an edit whose payload carries no countable diff;
          // the field is then simply absent and the call stays *uncovered* server-side rather than
          // being recorded as a zero-line change.
          const editResult = deriveEditResultCounts(input.tool_name, input.tool_response);
          if (editResult) event.edit_result = editResult;
          const shellResult = deriveShellChanges(input.tool_name, input.tool_response);
          if (shellResult) event.shell_result = shellResult;
        }
        break;

      case 'PostToolUseFailure':
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        event.error = input.error || input.tool_result || '';
        // Call identity (hook 2.24.0+): lets the viewer join the failure to its exact tool call
        // instead of matching by name + input. `null` on Claude Code versions that do not send it.
        event.tool_use_id = input.tool_use_id || null;
        break;

      case 'PermissionRequest':
        // Claude Code sends no tool_use_id here, so the viewer joins requests by name + input.
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        break;

      case 'PermissionDenied':
        // Fires only for auto-mode classifier denials. Hook 2.24.0+ also records the call
        // identity and the classifier's reason; both are `null` when Claude Code omits them.
        event.tool_name = input.tool_name || null;
        event.tool_input = input.tool_input || null;
        event.tool_use_id = input.tool_use_id || null;
        event.reason = input.reason || null;
        break;

      case 'SubagentStart':
        event.agent_id = input.agent_id || null;
        event.agent_type = input.agent_type || null;
        break;

      case 'SubagentStop':
        event.agent_id = input.agent_id || null;
        break;

      case 'PreCompact':
      case 'PostCompact':
        event.transcript_path = input.transcript_path || null;
        break;

      // Carry the git context on SessionStart so the server can link the session to its
      // repository from the very first uploaded chunk. Otherwise `git.repo` first appears on
      // `prompt_start` (telemetry-hook.js), and a session uploaded before its first prompt has
      // nothing to link against. Same shape as the prompt_start field; purely additive, so
      // servers that do not read it are unaffected.
      //
      // `root`/`worktreeRoot` are additive: `repo` collapses to `git.root` only when the
      // repo has no remote, so until now the absolute repo root was invisible to the server for
      // every repo that has one. Change surface needs it to turn a transcript's absolute
      // `file_path` into a repo-relative one; `worktreeRoot` differs only inside a linked worktree,
      // and is the root the session's own paths are actually written under.
      case 'SessionStart':
        event.git = git ? {
          repo: git.remote || git.root,
          root: git.root,
          worktreeRoot: git.worktreeRoot,
          branch: git.branch,
          user: git.user,
        } : null;
        // Not a git checkout: send the working folder instead, so the server can still group the
        // session under a per-user local repository (D4.7). Only when `git` is null — a git repo is
        // identified by `git.repo` alone. Additive; older servers ignore the field.
        if (!git && cwd) event.cwd = cwd;
        break;

      // SessionEnd, PostToolBatch, StopFailure: base event only
      default:
        break;
    }

    writeTelemetry(event, telemetryDir);

    hookLog(HOOK_FILE, sessionId, 'result', `${eventName} recorded to ${telemetryDir}`, cwd);

    // CLI tool wrapper (SessionStart only): started here so its bounded config fetch
    // (`toolWrapConfigTimeoutMs`) overlaps the otel announce below, awaited before the exit.
    const toolWrapSetup = eventName === 'SessionStart' ? setupToolWrap(cwd, sessionId, config) : null;

    // SessionStart is the primary spawn call site: `session.count`, `mcp_server_connection` and
    // `plugin_loaded` all fire before the first prompt, so a receiver armed only on the first
    // UserPromptSubmit would miss them. Unconditional per session (the receiver itself deduplicates
    // via EADDRINUSE) and gated only on the runtime switch.
    //
    // EVERY OTHER event this hook receives re-arms through the shared throttle. This hook is wired to
    // twelve events — PostToolUse, PostToolUseFailure, SessionEnd, PermissionRequest,
    // PermissionDenied, SubagentStart, SubagentStop, PreCompact, PostCompact, PostToolBatch,
    // StopFailure — and a working turn emits PostToolUse/PostToolBatch continuously. That matters
    // because the receiver's idle timeout used to be able to kill it mid-turn with nothing to revive
    // it: the only other re-arm is on UserPromptSubmit, and a long autonomous turn has no prompts (a
    // measured one ran 7 h 36 m on two), so its telemetry was lost for hours. Pinging at least once
    // per throttle window also keeps the receiver's idle timer from ever expiring mid-session, so
    // this prevents the death rather than only recovering from it. See maybeReArmOtelSession.
    //
    // Awaited (not fire-and-forget) so a stale-version restart (otel-register.js) has a chance to
    // run to completion before this process exits — bounded ~2s on the fast path, several seconds
    // longer only when a restart actually fires. Still wrapped by the same try/catch as before
    // (announceOtelSession/maybeReArmOtelSession never throw themselves, but the await keeps this
    // hook's own failure handling identical either way).
    // Phase 3 (DD-8): the shared receiver is also the per-user upload-queue runner, so in shared
    // launch mode every repo announces — with `otelEnabled: false` it registers with no signals
    // (buildRegistrationPayload). A legacy-mode repo with `otelEnabled: false` starts no receiver.
    /** @type {string[]} SessionStart `systemMessage` parts (DD-16). */
    const sessionStartWarnings = [];

    // Hook 4.0.0 ordering on SessionStart (FR-10):
    //   1. snapshot the user settings `env` — what this session's Claude Code read at startup;
    //   2. `bootstrapUserState` — creates the missing per-user state (runs whatever `otelEnabled`
    //      says: the shared receiver is also the upload runner);
    //   3./4. `resolveOtelPort` → `buildReceiverLaunch` (inside `isReceiverWanted` and
    //      `announceOtelSession` below) now find `port.json`, so shared mode applies this session;
    //   5. `checkOtelEndpoints` judges by the snapshot of step 1: OTEL keys the bootstrap has just
    //      written only take effect from the next Claude Code session, and the check says so.
    // The other callers of `resolveOtelPort` (send-logs-hook, the re-arm) only read the state.
    let userEnvSnapshot;
    let bootstrap = null;
    if (eventName === 'SessionStart') {
      userEnvSnapshot = snapshotUserSettingsEnv(process.env);
      bootstrap = await runUserStateBootstrap(cwd, sessionId, config);
    }

    if (eventName === 'SessionStart' && isReceiverWanted(config, cwd, sessionId)) {
      // DD-13 / FR-E1: which Claude Code runs this session decides whether project-scope telemetry
      // keys count (2.1.282 cutoff). Transcript tail first, then the user-level cache, then at most
      // once per 24 h `claude --version`. Never fails the hook. Only needed for the endpoint check.
      let claudeVersion = null;
      if (config.otelEnabled) {
        try {
          const resolved = resolveClaudeVersion({transcriptPath: input.transcript_path || null});
          claudeVersion = resolved.version;
          hookLog(HOOK_FILE, sessionId, 'result',
            `claude-version=${resolved.version || 'unknown'} source=${resolved.source}`, cwd);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, 'result', 'claude-version=unknown source=none', cwd);
          hookLog(HOOK_FILE, sessionId, 'error', `claude version lookup failed: ${err && err.message}`, cwd);
        }
      }

      // Hook 4.1.0 (FR-8): `replaceOlder` — a shared receiver older than this hook is stopped
      // (authenticated) and replaced by this plugin's copy before the register, waiting up to 90 s
      // for it (the SessionStart hook entry has `timeout: 120`). Throttled per OS user, fail-soft.
      const announced = await announceOtelSession(config, sessionId, cwd, git, HOOK_FILE, 'announced', {replaceOlder: true});

      // Once per session: warn when Claude Code's exporter does not point at the port the receiver
      // just got armed on — otherwise every OTEL record of the session is dropped silently. Shown to
      // the user via SessionStart's `systemMessage`; see otel-endpoint-check.js.
      // The traces endpoint is part of the check only when the project opted in (`otelTraces`).
      // The port and mode the announce resolved; re-resolved silently if the announce itself failed.
      // Skipped when OTEL is off for this repo: its receiver only runs the upload queue.
      if (config.otelEnabled) {
        const receiver = announced || resolveOtelPort(config, process.env, cwd, {sessionId, warn: false});
        const warning = checkOtelEndpoints(receiver.port, cwd, sessionId,
          {
            otelTraces: config.otelTraces,
            claudeVersion,
            mode: receiver.mode,
            userEnv: userEnvSnapshot,
            keysPending: bootstrap && bootstrap.settingsWritten ? bootstrap.settingsLabel : null,
          });
        if (warning) sessionStartWarnings.push(warning);
      }
    } else if (eventName !== 'SessionStart') {
      await maybeReArmOtelSession(config, sessionId, cwd, git, HOOK_FILE);
    }

    // DD-16: one merged `systemMessage` on SessionStart — the OTEL endpoint warning (above, only
    // when `otelEnabled`) and the Node.js version advisory (always; throttled to once per 24 h per
    // Node version in ~/.artisyn/node-check.json, never throws).
    if (eventName === 'SessionStart') {
      const nodeWarning = checkNodeVersion();
      if (nodeWarning) {
        sessionStartWarnings.push(nodeWarning);
        hookLog(HOOK_FILE, sessionId, 'result', 'node-version warning shown', cwd);
      }
      if (sessionStartWarnings.length > 0) {
        fs.writeSync(1, JSON.stringify({systemMessage: sessionStartWarnings.join('\n\n')}));
      }
    }

    if (toolWrapSetup) await toolWrapSetup;

    // Deferred one tick so a spawn failure — surfaced asynchronously via the child's 'error' event —
    // still reaches announceOtelSession's onError handler and lands in hook.log, instead of being
    // lost to an exit in the same tick. Matches telemetry-hook.js.
    setImmediate(() => process.exit(0));
  } catch (err) {
    hookLog(HOOK_FILE, null, 'error', err.message, null);
    process.stderr.write(`lifecycle-hook error: ${err.message}\n`);
    process.exit(0); // non-blocking: never fail Claude Code
  }
})();
