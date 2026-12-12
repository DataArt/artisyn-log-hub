#!/usr/bin/env node
/**
 * Claude Code Hook helper — prompt-triggered background upload (not a hook entry point itself).
 *
 * Spawned detached by `telemetry-hook.js` on `UserPromptSubmit` (when `sendLogsOnPromptEnabled`
 * is true and the throttle allows it). Since it is spawned with `stdio: 'ignore'`, it has no
 * stdin pipe and instead reads its input from `process.argv`:
 *
 *   node prompt-upload-hook.js --cwd <cwd> --sessionId <sessionId>
 *
 * The same values also arrive as `ARTISYN_PROMPT_UPLOAD_CWD`/`ARTISYN_PROMPT_UPLOAD_SESSION_ID`
 * env vars, and both sources are read here (argv first, env fallback). That redundancy is kept for
 * cross-version compatibility: a hook <= 2.5.1 launches this script on Windows through a VBScript
 * command line that carries env only (see spawn-hidden.js).
 *
 * Scope is deliberately narrow — only the current session's own files:
 *   artisyn — <telemetryDir>/<sessionId>.jsonl
 *   claude  — ~/.claude/projects/<slug>/<sessionId>.jsonl
 * (No subagent/workflow scan — that full-scan behavior stays in send-logs-hook.js, triggered on
 * Stop. The one manifest write here is DD-26's scoped-path recording of the session's own `claude`
 * transcript, see `runUploads`.)
 *
 * Safety mechanisms:
 *   - Watchdog: force-exits (code 1) after `sendLogsOnPromptTimeoutMs` so a hung/slow upload
 *     never leaves an orphaned detached process running indefinitely.
 *   - Shared upload lock (`<telemetryDir>/.upload.lock`, from `upload-logs.js`): mutually
 *     excludes this script from running concurrently with a Stop-triggered
 *     `send-logs-hook.js` run (or another prompt-triggered run) for the same project.
 *
 * Configure in .artisyn/config/log-hub.json / log-hub.local.json:
 *   serverUrl: "https://..."
 *   apiKey: "..."
 *   sendLogsTimeoutMs: 10000            (optional, default 10000 — per-request HTTP timeout)
 *   sendLogsOnPromptTimeoutMs: 60000    (optional, default 60000 — watchdog + lock staleness window)
 */

'use strict';
const fs = require('fs');
const path = require('path');

const { loadConfig, resolveTelemetryDir } = require('./env-context');
const { getWorkDirPath } = require('./git-context');
const { collectScopedFiles } = require('./session-files');
const { hookLog } = require('./hook-log');
const { uploadFileMaybeCompressed, uploadFileChunked, CHUNK_SIZE_BYTES, acquireUploadLock, releaseUploadLock, describeUploadLockHolder, formatServerOrigin } = require('./upload-logs');
const { sanitizeNdjson, formatDroppedLines } = require('./ndjson-sanitize');
const { stripUploadBody } = require('./binary-stub');
const { readSessionSnapshot, forgetSnapshot } = require('./harness-state');
const { recordScopedClaudeUpload, forgetFailedUploads } = require('./upload-skip');
const {
  uploadWithAppend, stateAfterFull, readScopedAppendState, failedUploadsIncludeKey,
  formatAppendResultLine, formatAppendFallbackLine,
} = require('./append-upload');

const HOOK_FILE = 'prompt-upload-hook.js';

// `--self-check`: the load check of every bundled entry (hook 5.0.0+) — every require above has run.
require('./hook-log').exitIfSelfCheck(HOOK_FILE);

// ---------------------------------------------------------------------------
// argv parsing
// ---------------------------------------------------------------------------

/**
 * Parse `--cwd <value>` / `--sessionId <value>` from argv (no stdin read),
 * falling back to `ARTISYN_PROMPT_UPLOAD_CWD`/`ARTISYN_PROMPT_UPLOAD_SESSION_ID` env vars for
 * whichever isn't present in argv — a hook <= 2.5.1 launches this script through a Windows
 * VBScript command line that can only pass values that way (see spawn-hidden.js).
 * @param {string[]} argv - typically `process.argv.slice(2)`
 * @param {NodeJS.ProcessEnv} env - typically `process.env`
 * @returns {{ cwd: string|null, sessionId: string|null }}
 */
function parseArgs(argv, env) {
  const result = { cwd: null, sessionId: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cwd' && i + 1 < argv.length) {
      result.cwd = argv[i + 1];
      i++;
    } else if (argv[i] === '--sessionId' && i + 1 < argv.length) {
      result.sessionId = argv[i + 1];
      i++;
    }
  }
  if (!result.cwd && env && env.ARTISYN_PROMPT_UPLOAD_CWD) {
    result.cwd = env.ARTISYN_PROMPT_UPLOAD_CWD;
  }
  if (!result.sessionId && env && env.ARTISYN_PROMPT_UPLOAD_SESSION_ID) {
    result.sessionId = env.ARTISYN_PROMPT_UPLOAD_SESSION_ID;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Upload work
// ---------------------------------------------------------------------------

/**
 * Format the `hook.log` `result` message for a successful upload — same two-count form as
 * `send-logs-hook.js`, so both upload paths read identically in a single `hook.log`.
 * @param {string} manifestKey
 * @param {{ wireBytes: number, plainBytes: number, requests: number, fallback: boolean }} result
 *   the reporting fields returned by `uploadFileMaybeCompressed()` / `uploadFileChunked()`
 * @returns {string}
 */
function formatUploadResultLine(manifestKey, result) {
  const { wireBytes, plainBytes, requests, fallback } = result;
  const kb = (bytes) => (bytes / 1024).toFixed(0);
  const reqs = `${requests} request${requests === 1 ? '' : 's'}`;
  const suffix = fallback ? ' [gzip fallback]' : '';
  const compressed = wireBytes > 0 && wireBytes < plainBytes;
  return compressed
    ? `${manifestKey}: uploaded ${kb(plainBytes)} KB → ${kb(wireBytes)} KB gz`
      + ` (${(plainBytes / wireBytes).toFixed(1)}x) in ${reqs}${suffix}`
    : `${manifestKey}: uploaded ${kb(plainBytes)} KB uncompressed in ${reqs}${suffix}`;
}

/**
 * DD-25 upload feedback: the server flags the failures it reports as delivered, so this path acts
 * on them too — forget their keys in both manifests (the caller holds `.upload.lock`) so the next
 * `Stop` re-sends them; `sessionDeleted` is logged and never retried. `manifestKey` (this upload's
 * own key) is kept: Design Decision 19 handles it at the call site. Never throws.
 * @param {string} telemetryDir
 * @param {{ failedUploads?: Array<{sessionId: string, type: string}>, sessionDeleted?: true }} result
 * @param {string} manifestKey
 * @param {string} sessionId
 * @param {string|null} cwd
 */
function applyUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd) {
  if (Array.isArray(result.failedUploads) && result.failedUploads.length > 0) {
    try {
      const removed = forgetFailedUploads(telemetryDir, result.failedUploads, manifestKey);
      if (removed.length > 0) {
        hookLog(HOOK_FILE, sessionId, 'result', `server reported failed uploads — will re-send: ${removed.join(', ')}`, cwd);
      }
    } catch (err) {
      hookLog(HOOK_FILE, sessionId, 'warn', `failed uploads not forgotten in the manifest: ${err.message}`, cwd);
    }
  }
  if (result.sessionDeleted === true) {
    hookLog(HOOK_FILE, sessionId, 'result', `${manifestKey}: session deleted on the server — upload ignored, not retried`, cwd);
  }
}

/**
 * Upload the scoped current-session files. Every invocation re-uploads whatever is currently on
 * disk; the server's idempotent upsert absorbs the resulting repeat uploads. The one exception is
 * the session's own `claude` transcript: its v2 manifest entry's append state is read, and when it
 * still describes the file only the new lines go to the append route (`append-upload.js`).
 *
 * DD-26 scoped-path recording: after a 201 for the session's own `claude` transcript, and only
 * when `sanitizeNdjson` dropped no line (so the records sent are the file's records — binary
 * payloads replaced with stubs by `binary-stub.js` do not count as a change), its entry goes
 * into both manifests (`.claude-logs.sent` and `.claude-logs.sent.v2`) with the read size and the
 * pre-read mtime, so the next `Stop` does not re-send an unchanged transcript. The `artisyn` file
 * is never recorded here (the full scan's body carries prepends this path does not). The caller
 * holds `.upload.lock`, which is what makes the manifest read-modify-write safe.
 * @param {string|null} cwd
 * @param {string} sessionId
 * @param {string} serverUrl
 * @param {string} apiKey
 * @param {number} timeoutMs
 * @param {string} telemetryDir
 */
async function runUploads(cwd, sessionId, serverUrl, apiKey, timeoutMs, telemetryDir) {
  const files = collectScopedFiles(cwd, sessionId, telemetryDir);

  // DD-19: this fast path never builds the catalog or runs the MCP probe — it only reads back
  // whichever snapshot id `send-logs-hook.js` last recorded for THIS session (`harness-state.js`'s
  // `sessionSnapshots`), and prepends a ref-only line to the artisyn body when one is known. A
  // session that has never been through a `Stop` yet has no recorded id, so it adds nothing here
  // and binds at the next `Stop` instead.
  const workDir = getWorkDirPath(cwd);
  const recordedSnapshotId = readSessionSnapshot(workDir, sessionId);

  let uploadedCount = 0;
  let failedCount = 0;

  for (const { namespace, filePath } of files) {
    const manifestKey = `${namespace}/${path.basename(filePath)}`;
    const isOwnTranscript = namespace === 'claude' && path.basename(filePath) === `${sessionId}.jsonl`;

    // DD-26: the pre-read mtime for the scoped-path recording.
    let preReadMtimeMs = null;
    if (isOwnTranscript) {
      try {
        preReadMtimeMs = fs.statSync(filePath).mtimeMs;
      } catch {
        preReadMtimeMs = null;
      }
    }

    let body;
    try {
      body = fs.readFileSync(filePath);
    } catch (err) {
      hookLog(HOOK_FILE, sessionId, 'fail', `${manifestKey}: cannot read file: ${err.message}`, cwd);
      failedCount++;
      continue;
    }

    // Drop torn/interleaved records so one broken line cannot make this session permanently
    // un-ingestable — the server rejects the whole body on the first malformed line, and this
    // hook re-uploads the same file on every prompt.
    const readSize = body.length;
    /** The raw file bytes, before sanitizing — what the append state describes. */
    const rawBuf = body;

    // Append path for the session's own transcript (traffic optimization, Design Decisions 18–20):
    // only the lines the server does not hold yet are sent. Any doubt falls through to the full
    // upload below, unchanged.
    if (isOwnTranscript) {
      const appended = await uploadWithAppend({
        buf: rawBuf,
        state: readScopedAppendState(telemetryDir, sessionId),
        manifestKey, serverUrl, apiKey, namespace, sessionId,
        parentSessionId: null, workflowRunId: null, agentMeta: null,
        timeoutMs, hookSessionId: sessionId, cwd, telemetryDir,
      });
      const recordAppend = (newState) => {
        if (preReadMtimeMs === null) return;
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, readSize, preReadMtimeMs, newState);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, 'warn', `${manifestKey}: manifest not recorded: ${err.message}`, cwd);
        }
      };
      let fallbackReason;
      if (appended.kind === 'none') {
        recordAppend(appended.newState);
        continue;
      } else if (appended.kind === 'appended') {
        applyUploadFeedback(telemetryDir, appended.result, manifestKey, sessionId, cwd);
        hookLog(HOOK_FILE, sessionId, 'result', formatAppendResultLine(manifestKey, appended), cwd);
        if (!failedUploadsIncludeKey(appended.result.failedUploads, manifestKey)) {
          uploadedCount++;
          recordAppend(appended.newState);
          continue;
        }
        fallbackReason = 'failed-feedback'; // Design Decision 19
      } else {
        fallbackReason = appended.reason;
      }
      const fallbackLine = formatAppendFallbackLine(manifestKey, fallbackReason);
      if (fallbackLine) hookLog(HOOK_FILE, sessionId, 'result', fallbackLine, cwd);
    }

    const sanitized = sanitizeNdjson(body);
    for (const msg of formatDroppedLines(manifestKey, sanitized)) {
      hookLog(HOOK_FILE, sessionId, 'warn', msg, cwd);
    }
    body = sanitized.body;
    if (sanitized.dropped.length > 0 && body.length === 0) {
      // Nothing survived: the server rejects an empty body with a 400, so skip the request
      // entirely rather than burning a round trip and logging a misleading upload failure.
      hookLog(HOOK_FILE, sessionId, 'fail', `${manifestKey}: no valid JSON lines left after sanitizing — nothing uploaded`, cwd);
      failedCount++;
      continue;
    }

    // Binary payloads in a transcript go out as stubs (transcript-binary-stub.md). No line is
    // dropped by it, so the manifest recording below (gated on no sanitize drop) still applies,
    // with the raw read size and append state.
    body = stripUploadBody(namespace, body).body;

    // DD-19: the artisyn file, and only when a snapshot id has already been recorded for this
    // session, gets the ref prepended and the query params sent — never `snapshotFull`, since this
    // path must stay fast (no catalog build, no probe) even on the id's first appearance here.
    let snapshotQuery = null;
    if (namespace === 'artisyn' && recordedSnapshotId) {
      const refLine = Buffer.from(JSON.stringify({ type: 'harness-snapshot-ref', snapshotId: recordedSnapshotId }) + '\n', 'utf8');
      body = Buffer.concat([refLine, body]);
      snapshotQuery = { snapshotId: recordedSnapshotId, snapshotFull: false };
    }

    const bodyBytes = Buffer.byteLength(body);

    // The routing test stays the *uncompressed* size: `uploadFileMaybeCompressed()` decides for
    // itself whether the single request it sends is gzipped.
    const result = bodyBytes > CHUNK_SIZE_BYTES
      ? await uploadFileChunked(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, sessionId, cwd, null, null, telemetryDir, manifestKey, snapshotQuery)
      : await uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, sessionId, cwd, null, null, snapshotQuery, null, telemetryDir);
    const { success, reason, unknownSnapshotId } = result;

    applyUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd);

    if (success) {
      uploadedCount++;
      hookLog(HOOK_FILE, sessionId, 'result', formatUploadResultLine(manifestKey, result), cwd);
      if (isOwnTranscript && preReadMtimeMs !== null && sanitized.dropped.length === 0) {
        // The append state goes with the entry (Design Decisions 15, 19): none when the server
        // reported this very file as failed.
        const fullState = failedUploadsIncludeKey(result.failedUploads, manifestKey) ? null : stateAfterFull(rawBuf);
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, readSize, preReadMtimeMs, fullState);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, 'warn', `${manifestKey}: manifest not recorded: ${err.message}`, cwd);
        }
      }
      // DD-21's self-heal: the server told us a purge dropped the row this ref pointed at —
      // forget it so the next `Stop` (or the next prompt, once a `Stop` re-records a fresh id)
      // resends the full body instead of the ref again.
      if (snapshotQuery && unknownSnapshotId === snapshotQuery.snapshotId) {
        forgetSnapshot(workDir, unknownSnapshotId);
        hookLog(HOOK_FILE, sessionId, 'result', `harness: snapshot ${unknownSnapshotId.slice(0, 12)} unknown on server — will resend`, cwd);
      }
    } else {
      failedCount++;
      hookLog(HOOK_FILE, sessionId, 'fail', `${manifestKey}: ${reason}`, cwd);
    }
  }

  // See send-logs-hook.js's matching `target=` note: names the config-driven destination on every
  // run so a stale/mistyped `serverUrl` is visible without waiting for an upload to fail.
  hookLog(HOOK_FILE, sessionId, 'result',
    `done: uploaded=${uploadedCount} failed=${failedCount} total=${files.length}`
    + ` target=${formatServerOrigin(serverUrl)}`, cwd);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const { cwd, sessionId } = parseArgs(process.argv.slice(2), process.env);

  const config = loadConfig(cwd, { sessionId });

  // Watchdog: the first action after config load. Deliberately not
  // `.unref()`'d — it must keep this detached process alive long enough to force-exit it if
  // the upload work below hangs.
  setTimeout(() => {
    process.exit(1);
  }, config.sendLogsOnPromptTimeoutMs);

  const serverUrl = (config.serverUrl || '').trim().replace(/\/$/, '');
  const apiKey = (config.apiKey || '').trim();
  const timeoutMs = config.sendLogsTimeoutMs;

  if (!serverUrl || !apiKey || !sessionId) {
    process.exit(0);
  }

  const telemetryDir = resolveTelemetryDir(cwd, config);

  const lockResult = acquireUploadLock(telemetryDir, 2 * config.sendLogsOnPromptTimeoutMs);
  if (!lockResult.acquired) {
    const holder = describeUploadLockHolder(telemetryDir);
    hookLog(HOOK_FILE, sessionId, 'result', `skipped: upload lock held${holder ? ` (${holder})` : ''}`, cwd);
    process.exit(0);
  }

  try {
    await runUploads(cwd, sessionId, serverUrl, apiKey, timeoutMs, telemetryDir);
  } finally {
    releaseUploadLock(telemetryDir);
  }
  process.exit(0);
}

main().catch((err) => {
  hookLog(HOOK_FILE, null, 'error', err.message, null);
  process.exit(0);
});
