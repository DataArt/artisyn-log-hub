#!/usr/bin/env node
/**
 * Claude Code Hook — Stop / SessionEnd events
 * Uploads collected JSONL telemetry files to the artisyn-log-hub server.
 *
 * Two modes, by event:
 *   Stop             — the full multi-session scan described below.
 *   SessionEnd       — a short, scoped flush of just this session's own artisyn + claude files
 *                      (`runSessionEndFlush`). `Stop` is otherwise the only trigger that ships a
 *                      session's own files, so a `Stop` that lost the upload lock used to strand
 *                      them until an unrelated session's later scan picked them up.
 *
 * Collects four namespaces:
 *   artisyn         — files from TELEMETRY_DIR (default <cwd>/.artisyn/ai_work_dir/telemetry)
 *   claude          — files from ~/.claude/projects/<slug>/<session>.jsonl
 *   claude-subagent — files from ~/.claude/projects/<slug>/<session>/subagents/<agent-id>.jsonl
 *                     (also .../subagents/workflows/<wf-id>/<agent-id>.jsonl). Parent linkage
 *                     (parentSessionId) is derived from the sibling <agent-id>.meta.json's
 *                     parentAgentId when present, so nested agents (agent spawns agent spawns
 *                     agent) upload with their true immediate parent, not always flattened onto
 *                     the root session. Falls back to the root session id when .meta.json is
 *                     missing, has no parentAgentId (older Claude Code / true depth-1 agents), or
 *                     fails to parse. The same .meta.json's `description` / `workflowPhase`
 *                     (trimmed, cut to 255 code points) are sent as the optional
 *                     `agentDescription` / `workflowPhase` upload params (hook 2.31.0+).
 *   claude-otel    — chunk files from <TELEMETRY_DIR>/otel/<session-id>/, written by this
 *                     project's own OTLP receiver (otel-receiver.js). The directory belongs to
 *                     exactly one project, so every file in it is uploaded unfiltered. Gated on
 *                     the `otelEnabled` config key, and pruned by `otelRetentionDays` at the end
 *                     of each run.
 *
 * Manifest (<telemetry_dir>/.claude-logs.sent) tracks already-uploaded files
 * by size so unchanged files are skipped on subsequent runs.
 *
 * Configure in .artisyn/config/log-hub.json / log-hub.local.json:
 *   serverUrl: "https://..."
 *   apiKey: "..."
 *   sendLogsTimeoutMs: 10000   (optional, default 10000)
 */

'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { loadConfig, resolveTelemetryDir, resolveOtelDir, resolveOtelNumber, resolveOtelPort, isCompactJson } = require('./env-context');
const { getGitRoot, getWorkDirPath } = require('./git-context');
const { hookLog, getHookVersion, readLogTail } = require('./hook-log');
const { readRecommendations, upsertRecommendation, removeRecommendation } = require('./recommendations');
const { maybeReArmOtelSession, queryOtelSessionStatus, spawnSharedReceiverNoHello } = require('./otel-register');
const { buildOtelStatusEvent, deriveState, shouldWriteStatus, resolveEffectiveOtel, resolveClaudeVersion, isArtisynEndpoint } = require('./otel-status');
const { readManagedOtel, SIGNAL_ENDPOINT_KEYS, GENERIC_ENDPOINT_KEY } = require('./managed-settings');
const { loadOtelScopes } = require('./otel-endpoint-check');
const { readOtelStatusMark, writeOtelStatusMark } = require('./throttle-state');
const { writeTelemetry } = require('./write-telemetry');
const { uploadFileChunked, uploadFileMaybeCompressed, CHUNK_SIZE_BYTES, acquireUploadLockWithWait, releaseUploadLock, describeUploadLockHolder, formatServerOrigin } = require('./upload-logs');
const { collectScopedFiles, findProjectSlugDirs, transcriptBelongsToRepo } = require('./session-files');
const { sanitizeNdjson, formatDroppedLines } = require('./ndjson-sanitize');
const { stripUploadBody } = require('./binary-stub');
const {
  openBlockedRun, chunkKey, formatBlockedSummary, blockedRecommendationText, BLOCKED_RECOMMENDATION,
} = require('./otel-blocked');
const {
  uploadWithAppend, stateAfterFull, appendStateForEntry, readScopedAppendState, failedUploadsIncludeKey,
  formatAppendResultLine, formatAppendFallbackLine,
} = require('./append-upload');
const {
  MANIFEST_V2_NAME, decideUploadSkip, paramsSha256, readManifestV1, writeManifestV1, readManifestV2, writeManifestV2,
  recordScopedClaudeUpload, forgetFailedUploadsInMaps, forgetFailedUploads,
} = require('./upload-skip');
const { buildProcessMarkerEnv, killProcessTree } = require('./process-marker');
const { minimalEnv, resolveSpawn } = require('./safe-spawn');
const { readMcpApprovals, isProjectMcpServerApproved, resolveSessionCwd, logSessionMove } = require('./hook-guards');
const { readKnownSnapshots, rememberSnapshot, forgetSnapshot, recordSessionSnapshot } = require('./harness-state');
const { buildHarnessSnapshot, toMetadataOnlyUpload, HARNESS_SNAPSHOT_SCHEMA_VERSION } = require('./harness-snapshot');
const { buildCodeInventory } = require('./code-inventory');
const { buildOkfSnapshot, buildOkfSnapshotRef } = require('./okf-snapshot');
const { readKnownOkfSnapshots, rememberOkfSnapshot, forgetOkfSnapshot } = require('./okf-state');
const { createOkfExternalRun } = require('./okf-external');
const { claudeConfigDir } = require('./claude-config-dir');
const {
  validateJob, claimJob, releaseClaim, applyJobEnv, moveJobToFailed, classifyRunOutcome, JOB_EXIT,
  buildJob, buildJobName, writeJobAtomic, queueDir, readHeartbeat, isHeartbeatFresh, isQueueDirUsable,
  decideHandOff, shouldSpawnReceiver, markReceiverSpawn, backoffMs, listJobsForRepo, listStuckJobs,
  listFailedJobsForRepo, countFailedJobs, jobLimitReason, UPLOAD_CONTRACT,
} = require('./upload-queue');
const { effectiveNodeVersion } = require('./node-version-check');

const HOOK_FILE = 'send-logs-hook.js';

// `--self-check-parsers` (hook 5.0.0+, build check): loads the tree-sitter grammars of the upload
// path from `wasm/` next to this script and parses one command each. Lazy: nothing else loads them.
const SELF_CHECK_PARSERS = process.argv.includes('--self-check-parsers');
if (SELF_CHECK_PARSERS) {
  require('./shell-parsers').selfCheckParsers().then(
    (roots) => {
      process.stdout.write(JSON.stringify({ selfCheckParsers: 'ok', ...roots }) + '\n');
      process.exit(0);
    },
    (err) => {
      process.stderr.write(`self-check-parsers: ${err && err.stack ? err.stack : String(err)}\n`);
      process.exit(1);
    },
  );
} else {
  // `--self-check`: the installer's post-install load check — every require above has run.
  require('./hook-log').exitIfSelfCheck(HOOK_FILE);
}

// Upload-lock wait budgets (see `acquireUploadLockWithWait`). `Stop` blocks the interactive turn,
// so it only rides out a lock that is about to be released. The `SessionEnd` fallback (DD-7) waits
// a little longer and, when the lock stays busy, queues a job for the shared receiver instead.
const LOCK_WAIT_STOP_MS = 2000;
const LOCK_WAIT_SESSION_END_MS = 800;
const LOCK_POLL_INTERVAL_MS = 250;

/** `, holder pid=… age=…s` for a `skipped: upload lock held` line, or '' when the lock is gone. */
function lockHolderSuffix(telemetryDir) {
  const holder = describeUploadLockHolder(telemetryDir);
  return holder ? `, ${holder}` : '';
}

// Static, coarse schema-size estimate for the MCP `tools/list` probe.
// Deliberately a separate, fixed constant from the per-model `BYTES_PER_TOKEN` ratios
// (see docs/knowledgebase/token-byte-ratio.md, currently 3.5/2.7) that drive token estimation
// elsewhere in this codebase — the FR mandates one fixed, coarse ÷4 estimate for this specific
// static indicator, not the more accurate per-model ratio.
const MCP_SCHEMA_CHARS_PER_TOKEN = 4;

// Manifest write batching bounds — see `flushManifest()` in `runUpload()`. Both are deliberately
// small: they exist to stop the whole-map rewrite from running once per uploaded file, not to
// defer durability, so the crash window stays a handful of redundant re-uploads.
const MANIFEST_FLUSH_EVERY = 25;
const MANIFEST_FLUSH_INTERVAL_MS = 1000;

// ---------------------------------------------------------------------------
// Code-inventory throttle state
// ---------------------------------------------------------------------------

/**
 * How often one repo root may be re-measured. Six hours is a working day quartered: long enough
 * that the `git diff --numstat` walk is invisible next to the upload it rides on (once per window
 * vs. many uploads), short enough that the denominator tracks a day's worth of commits. The
 * snapshot is only ever a denominator, so it needs to be *recent*, not live.
 */
const CODE_INVENTORY_THROTTLE_MS = 6 * 60 * 60 * 1000;

/**
 * Its own state file, separate from `harness-state.json` — the two are throttled on entirely
 * different signals (a harness fingerprint vs. a clock), and sharing a file would couple a
 * once-per-session decision to a six-hourly one.
 */
const CODE_INVENTORY_STATE_FILE = 'code-inventory-state.json';
const CODE_INVENTORY_STATE_VERSION = 1;

/**
 * Read `{ <repoRoot>: <lastReportedAtMs> }`, or `{}` on any problem.
 *
 * Keyed by repo root even though the state file already lives inside one repo's work dir: a
 * monorepo checkout can be reached through more than one path, and a wrong-repo snapshot is worse
 * than a redundant one. Fail-open on every error (missing, unreadable, malformed, wrong version) —
 * the cost is one extra measurement, whereas failing closed would silently stop reporting the
 * denominator with no signal.
 *
 * @param {string} workDir
 * @returns {Record<string, number>}
 */
function readCodeInventoryState(workDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(workDir, CODE_INVENTORY_STATE_FILE), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return {};
    if (parsed.version !== CODE_INVENTORY_STATE_VERSION) return {};
    const roots = parsed.roots;
    if (!roots || typeof roots !== 'object') return {};
    /** @type {Record<string, number>} */
    const out = {};
    for (const [root, at] of Object.entries(roots)) {
      if (typeof at === 'number' && Number.isFinite(at)) out[root] = at;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Persist the state with a temp-file + rename, so a crash mid-write cannot leave a truncated JSON
 * that the next run would have to treat as "never reported". Never throws: failing to record a
 * report costs one redundant snapshot next run, and must not fail an upload that already succeeded.
 *
 * @param {string} workDir
 * @param {Record<string, number>} roots
 * @returns {boolean} true when the state reached disk
 */
function writeCodeInventoryState(workDir, roots) {
  const target = path.join(workDir, CODE_INVENTORY_STATE_FILE);
  const tmp = `${target}.tmp`;
  try {
    fs.mkdirSync(workDir, { recursive: true });
    const doc = {
      version: CODE_INVENTORY_STATE_VERSION,
      roots,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // nothing left to clean up
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Manifest helpers
// ---------------------------------------------------------------------------

/** @param {string} manifestPath @returns {Map<string, number>} */
function readManifest(manifestPath) {
  return readManifestV1(manifestPath);
}

/**
 * Rewrite both manifests from the current maps, in the same flush: the old `.claude-logs.sent`
 * (unchanged format, still read by older hooks) and `.claude-logs.sent.v2` (DD-26, see
 * `upload-skip.js`). Each is written with temp file + rename, not a direct write: this rewrites the
 * WHOLE map (tens of thousands of lines), and a crash or a full disk partway through a direct
 * `writeFileSync` leaves a truncated manifest whose missing entries would silently look
 * un-uploaded. A failure is logged and never stops the run.
 * @param {string} telemetryDir
 * @param {string} manifestPath
 * @param {Map<string, number>} map
 * @param {string|null} sessionId
 * @param {string|null} cwd
 * @param {Map<string, object>} [mapV2] - absent only for callers that keep no v2 map
 */
function writeManifest(telemetryDir, manifestPath, map, sessionId, cwd, mapV2) {
  const fail = (what, err) => {
    const msg = `failed to write ${what}: ${err.message}`;
    process.stderr.write(`send-logs-hook: ${msg}\n`);
    hookLog(HOOK_FILE, sessionId, 'error', msg, cwd);
  };
  try {
    writeManifestV1(manifestPath, map);
  } catch (err) {
    fail('manifest', err);
  }
  if (!mapV2) return;
  try {
    writeManifestV2(path.join(telemetryDir, MANIFEST_V2_NAME), mapV2);
  } catch (err) {
    fail('manifest v2', err);
  }
}

// ---------------------------------------------------------------------------
// MCP probe helpers
// ---------------------------------------------------------------------------
//
// The static catalog/agents/systemContext/MCP-config builders that used to live here
// (`buildClaudeMdContext`, `buildAgentDefinitions`, `extractMcpServers`, the static half of
// `buildMcpConfig`) moved to `harness-snapshot.js` (`buildHarnessSnapshot`) per DD-1–DD-3 of the
// `2026-10-16-sysctx-skill-source` plan. Only the live MCP probe stays here: DD-7 runs it at most
// once per run, and only when the computed `snapshotId` turns out unknown.

/**
 * Probe one stdio-transport MCP server: spawn `cfg.command` with `cfg.args`, send a JSON-RPC
 * `initialize` request followed by `tools/list` over its stdin (newline-delimited JSON, per the
 * MCP stdio transport spec), and resolve once a matching `tools/list` response arrives or
 * `timeoutMs` elapses — whichever comes first.
 *
 * Fail-open, always: a spawn failure, a timeout, or a malformed/unexpected response all resolve
 * `{connected: false, tools: []}` rather than throwing or rejecting — a broken/slow MCP server
 * must never fail the Stop-hook upload it happens to ride along with.
 *
 * Hook 3.5.0 (FR-21/FR-22): the server is started without a shell (`safe-spawn.js` — a Windows
 * `.cmd` shim such as `npx.cmd` goes through `cmd.exe /d /s /c` with every argument quoted, and an
 * argument `cmd.exe` would still expand is refused) and with `minimalEnv()` plus the server's own
 * `env` block from its config, never the user's whole environment. A command that cannot be
 * started that way resolves "disconnected" without spawning anything.
 *
 * @param {string} name - server name; used only for parity with the per-server call site (not
 *   sent over the wire).
 * @param {{command?: string, args?: string[]}} cfg - raw (unscrubbed) server config; only
 *   `command`/`args` are used, so a caller may pass the same object it read from disk.
 * @param {number} timeoutMs
 * @param {{sessionId?: string|null}} [markerMeta] - provenance stamped into the probe child's
 *   environment (`process-marker.js`). Optional so older call sites keep working unchanged.
 * @returns {Promise<{connected: boolean, tools: Array<{name: string, schemaSizeTokens: number}>}>}
 */
function probeMcpServerTools(name, cfg, timeoutMs, markerMeta = {}) {
  const INITIALIZE_ID = 1;
  const TOOLS_LIST_ID = 2;

  return new Promise((resolve) => {
    let settled = false;
    let child = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // killProcessTree, not child.kill(): with `shell: true` on Windows `child` is the `cmd.exe`
      // wrapper and the server itself is its grandchild, so killing the child alone orphans a
      // live MCP server that then survives until reboot. Six such orphans (up to five days old)
      // were found on the dev machine before this change.
      killProcessTree(child);
      resolve(result);
    };

    const timer = setTimeout(() => finish({ connected: false, tools: [] }), timeoutMs);

    const invocation = resolveSpawn(cfg.command, Array.isArray(cfg.args) ? cfg.args : [], { env: process.env });
    if (!invocation) {
      finish({ connected: false, tools: [] });
      return;
    }
    const serverEnv = {};
    if (cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)) {
      for (const [k, v] of Object.entries(cfg.env)) if (typeof v === 'string') serverEnv[k] = v;
    }

    try {
      child = spawn(invocation.file, invocation.args, {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
        shell: false,
        ...invocation.options,
        env: Object.assign(
          {},
          minimalEnv(process.env),
          serverEnv,
          buildProcessMarkerEnv(`mcp-probe:${name}`, {
            sessionId: markerMeta.sessionId || null,
            hookFile: HOOK_FILE,
            hookVersion: getHookVersion(),
          }),
        ),
      });
    } catch {
      finish({ connected: false, tools: [] });
      return;
    }

    child.on('error', () => finish({ connected: false, tools: [] }));

    let buffer = '';
    let toolsListSent = false;

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        newlineIdx = buffer.indexOf('\n');
        if (!line) continue;

        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue; // not a JSON-RPC line (e.g. stray server log line on stdout) — skip it
        }
        if (!msg || typeof msg !== 'object') continue;

        if (msg.id === INITIALIZE_ID && !toolsListSent) {
          toolsListSent = true;
          try {
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
            child.stdin.write(JSON.stringify({
              jsonrpc: '2.0', id: TOOLS_LIST_ID, method: 'tools/list', params: {},
            }) + '\n');
          } catch {
            finish({ connected: false, tools: [] });
          }
          continue;
        }

        if (msg.id === TOOLS_LIST_ID) {
          const rawTools = msg.result && Array.isArray(msg.result.tools) ? msg.result.tools : [];
          const tools = rawTools
            .filter((t) => t && typeof t.name === 'string')
            .map((t) => ({
              name: t.name,
              schemaSizeTokens: Math.round(
                JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length
                / MCP_SCHEMA_CHARS_PER_TOKEN,
              ),
            }));
          finish({ connected: true, tools });
          return;
        }
      }
    });

    try {
      child.stdin.write(JSON.stringify({
        jsonrpc: '2.0',
        id: INITIALIZE_ID,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'artisyn-log-hub-mcp-probe', version: '1.0.0' },
        },
      }) + '\n');
    } catch {
      finish({ connected: false, tools: [] });
    }
  });
}

// ---------------------------------------------------------------------------
// File collection helpers
// ---------------------------------------------------------------------------

/**
 * List non-empty *.jsonl files in a directory (top-level only).
 * @param {string} dir
 * @returns {{ name: string, size: number }[]}
 */
function listJsonlFiles(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.jsonl'))
      .map((e) => {
        try {
          const stat = fs.statSync(path.join(dir, e.name));
          return { name: e.name, size: stat.size };
        } catch {
          return null;
        }
      })
      .filter((f) => f !== null && f.size > 0);
  } catch {
    return [];
  }
}

/**
 * List OTEL chunk files across every session directory under `<otelDir>/<sessionId>/`, in write
 * order.
 *
 * The receiver names each chunk `<epochMs>-<seq>.jsonl` with a fixed-width stamp and a zero-padded
 * sequence, so sorting the basenames lexicographically across all sessions reproduces the order
 * the chunks were received — which is the order they must be uploaded in. `.tmp` files (a receiver
 * killed mid-write) are ignored by the `.jsonl` filter and swept by the prune.
 *
 * Fail-open like `listJsonlFiles`: an absent or unreadable directory yields nothing.
 *
 * @param {string} otelDir
 * @returns {{ sessionId: string, name: string, size: number, filePath: string }[]}
 */
function listOtelChunks(otelDir) {
  let sessionDirs;
  try {
    sessionDirs = fs
      .readdirSync(otelDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return []; // directory absent or unreadable — nothing to collect
  }

  const chunks = [];
  for (const sessionId of sessionDirs) {
    const sessionDir = path.join(otelDir, sessionId);
    for (const { name, size } of listJsonlFiles(sessionDir)) {
      chunks.push({ sessionId, name, size, filePath: path.join(sessionDir, name) });
    }
  }
  // Global write order, not per-session: the epoch-ms prefix is comparable across sessions.
  chunks.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return chunks;
}

/**
 * Max length (in code points) of an agent meta label sent to the server. Mirrors
 * `AGENT_META_MAX_LENGTH` in `server/src/logs/agent-meta-param.ts` — keep the two in sync.
 */
const AGENT_META_MAX_LENGTH = 255;

/**
 * Sanitise an agent meta label (description / workflow phase). Plain-JS copy of the server's
 * `sanitizeAgentMeta` (`server/src/logs/agent-meta-param.ts`): a non-string gives null; otherwise
 * the value is trimmed, an empty result gives null, and the rest is cut to
 * AGENT_META_MAX_LENGTH code points (never splitting a surrogate pair).
 * @param {unknown} v
 * @returns {string|null}
 */
function sanitizeAgentMeta(v) {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  return Array.from(trimmed).slice(0, AGENT_META_MAX_LENGTH).join('');
}

/**
 * Read the sibling <agent-id>.meta.json file for a sub-agent JSONL file (once) and return the
 * fields the hook forwards:
 *  - `parentAgentId` — a non-empty string, not trimmed (drives `parentSessionId`);
 *  - `description` — the agent's `description`, sanitised per `sanitizeAgentMeta`;
 *  - `workflowPhase` — the agent's `workflowPhase`, sanitised per `sanitizeAgentMeta`.
 * Other meta fields (`agentType`, `spawnDepth`, …) are ignored. Fail-open: a missing file,
 * unreadable file or malformed JSON gives all three as null, so the caller falls back to
 * root-session flattening and sends no labels (the pre-existing behavior).
 * @param {string} metaPath
 * @returns {{parentAgentId: string|null, description: string|null, workflowPhase: string|null}}
 */
function readAgentMeta(metaPath) {
  try {
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        parentAgentId:
          typeof parsed.parentAgentId === 'string' && parsed.parentAgentId ? parsed.parentAgentId : null,
        description: sanitizeAgentMeta(parsed.description),
        workflowPhase: sanitizeAgentMeta(parsed.workflowPhase),
      };
    }
  } catch {
    // missing/unreadable file or malformed JSON — fail open, caller falls back to the root
  }
  return { parentAgentId: null, description: null, workflowPhase: null };
}

/**
 * Prune this project's OTEL directory, walking each `<otelDir>/<sessionId>/` chunk directory.
 *
 * Deletes every chunk whose mtime is older than `retentionDays`, plus any zero-byte `*.jsonl`
 * (which `listJsonlFiles` filters out, so it would otherwise never be uploaded and never be
 * reconsidered) and any leftover `*.tmp` from a receiver killed mid-write.
 *
 * The current session's chunks are never deleted — its receiver is still producing them. Unlike
 * the old one-file-per-session layout, chunks are immutable once renamed into place, so an
 * already-uploaded chunk of the current session is still retained here; retention age, not upload
 * state, is what governs deletion.
 *
 * An emptied session directory is removed too, so the otel dir does not accumulate stale dirs.
 *
 * Call sites must already hold the telemetryDir upload lock: the otel directory lives
 * inside telemetryDir, so that lock already serialises this against another Stop run of
 * the same project (no new lock).
 *
 * Fail-open throughout: a missing/unreadable directory prunes nothing, and each unlink is
 * individually try/catched so one locked file (a Windows anti-virus scan, an editor
 * holding a handle) cannot abort the sweep.
 *
 * Chunks listed in `failedPaths` are never deleted either: their upload failed
 * in this very run, so expiring them now would turn a transient server outage that happened to
 * coincide with the retention cutoff into silent data loss. They are reconsidered next run.
 *
 * Chunks listed in `blockedPaths` (a record in `otel-blocked.json`, FR-3) are never deleted here
 * either, whatever their age: only the blocked-chunk disk guard (otel-blocked.js) may delete them.
 * The record file itself sits in the otel dir root, which this walk never touches.
 *
 * @param {string} otelDir
 * @param {number} retentionDays
 * @param {string|null} hookSessionId
 * @param {string|null} cwd - project dir, so an unlink failure can be surfaced in hook.log
 * @param {Set<string>} [failedPaths] - absolute chunk paths whose upload failed this run
 * @param {Set<string>} [blockedPaths] - absolute chunk paths with a blocked record
 * @returns {{ deleted: number, failed: number, kept: number }}
 */
function pruneOtelDir(otelDir, retentionDays, hookSessionId, cwd, failedPaths = new Set(), blockedPaths = new Set()) {
  const result = { deleted: 0, failed: 0, kept: 0 };
  const cutoffMs = Date.now() - retentionDays * 86400000;

  let sessionDirs;
  try {
    sessionDirs = fs
      .readdirSync(otelDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return result; // directory absent or unreadable — nothing to prune
  }

  for (const sessionId of sessionDirs) {
    const sessionDir = path.join(otelDir, sessionId);
    const isCurrent = hookSessionId !== null && sessionId === hookSessionId;

    let entries;
    try {
      entries = fs.readdirSync(sessionDir, { withFileTypes: true });
    } catch {
      continue; // vanished or unreadable — skip this session
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const isChunk = entry.name.endsWith('.jsonl');
      const isTemp = entry.name.endsWith('.tmp');
      if (!isChunk && !isTemp) continue;

      const filePath = path.join(sessionDir, entry.name);
      let stat;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue; // vanished between readdir and stat
      }

      const expired = stat.mtimeMs < cutoffMs;
      const empty = stat.size === 0;
      // A .tmp older than the cutoff is abandoned; a fresh one may be a write in flight.
      const abandonedTemp = isTemp && expired;
      const failedThisRun = isChunk && failedPaths.has(filePath);
      const blocked = isChunk && blockedPaths.has(filePath);
      const shouldDelete = isTemp ? abandonedTemp : !isCurrent && !failedThisRun && !blocked && (expired || empty);
      if (!shouldDelete) {
        result.kept++;
        continue;
      }

      try {
        fs.unlinkSync(filePath);
        result.deleted++;
      } catch (err) {
        result.failed++;
        hookLog(HOOK_FILE, hookSessionId, 'warn', `otel prune: cannot delete ${sessionId}/${entry.name}: ${err.message}`, cwd);
      }
    }

    // Drop the directory once it holds nothing — never the current session's, which is still live.
    if (!isCurrent) {
      try {
        fs.rmdirSync(sessionDir);
      } catch {
        // not empty, or locked — inert either way, retried next run
      }
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Parse the `--otel-sweep --cwd <dir>` invocation the OTEL receiver uses to ship its telemetry tail
 * (see `spawnOtelSweep()` in otel-receiver.js). Returns null for every other invocation, including
 * the normal hook one, which carries no arguments at all.
 *
 * @param {string[]} argv - `process.argv`
 * @returns {{ cwd: string|null }|null}
 */
function parseOtelSweepArgs(argv) {
  const args = argv.slice(2);
  if (!args.includes('--otel-sweep')) return null;
  const cwdIdx = args.indexOf('--cwd');
  const cwd = cwdIdx >= 0 && typeof args[cwdIdx + 1] === 'string' && args[cwdIdx + 1] && !args[cwdIdx + 1].startsWith('--')
    ? args[cwdIdx + 1]
    : null;
  return { cwd };
}

/**
 * Parse the `--run-job <jobPath>` invocation the shared receiver uses to run one queued upload job
 * (DD-5). Returns null for every other invocation; `jobPath` is null when the flag has no value.
 *
 * @param {string[]} argv - `process.argv`
 * @returns {{ jobPath: string|null }|null}
 */
function parseRunJobArgs(argv) {
  const args = argv.slice(2);
  const idx = args.indexOf('--run-job');
  if (idx < 0) return null;
  const value = args[idx + 1];
  const jobPath = typeof value === 'string' && value && !value.startsWith('--') ? value : null;
  return { jobPath };
}

/**
 * Upload one OTEL chunk and delete it on success — the same read → sanitize → upload → unlink path
 * `runUpload()` applies to a `claude-otel` entry, minus everything manifest-related.
 *
 * @returns {Promise<{ success: boolean, reason: string|null }>}
 */
async function uploadOtelChunkNoManifest(chunk, serverUrl, apiKey, timeoutMs, cwd, telemetryDir) {
  const { sessionId, name, filePath } = chunk;
  const manifestKey = `claude-otel/${sessionId}/${name}`;

  let body;
  try {
    body = fs.readFileSync(filePath);
  } catch (err) {
    hookLog(HOOK_FILE, null, 'fail', `${manifestKey}: cannot read file: ${err.message}`, cwd);
    return { success: false, reason: `cannot read file: ${err.message}`, retryable: true };
  }

  const sanitized = sanitizeNdjson(body);
  for (const msg of formatDroppedLines(manifestKey, sanitized)) {
    hookLog(HOOK_FILE, null, 'warn', msg, cwd);
  }
  body = sanitized.body;
  if (sanitized.dropped.length > 0 && body.length === 0) {
    const reason = 'no valid JSON lines left after sanitizing';
    hookLog(HOOK_FILE, null, 'fail', `${manifestKey}: ${reason}`, cwd);
    return { success: false, reason };
  }

  const bodyBytes = Buffer.byteLength(body);
  const result = bodyBytes > CHUNK_SIZE_BYTES
    ? await uploadFileChunked(serverUrl, apiKey, 'claude-otel', sessionId, body, timeoutMs, null, cwd, null, null, telemetryDir, manifestKey)
    : await uploadFileMaybeCompressed(serverUrl, apiKey, 'claude-otel', sessionId, body, timeoutMs, null, cwd, null, null, null, null, telemetryDir);
  // DD-25: the server flags the failures it reports as delivered, so act on them here too.
  applyScopedUploadFeedback(telemetryDir, result, manifestKey, null, cwd);

  if (!result.success) {
    hookLog(HOOK_FILE, null, 'fail', `${manifestKey}: ${result.reason}`, cwd);
    return {
      success: false,
      reason: result.reason,
      statusCode: result.statusCode,
      unreachable: result.unreachable === true,
      errorCode: result.errorCode,
      // FR-3: refused by an intermediary in every encoding — the caller records it as blocked.
      blockedByIntermediary: result.blockedByIntermediary === true,
      snippet: typeof result.snippet === 'string' ? result.snippet : '',
    };
  }

  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    // Left on disk: the next Stop run re-uploads it (the server upsert is idempotent) and then
    // deletes or fingerprints it; the retention prune is the final fallback.
    hookLog(HOOK_FILE, null, 'warn', `otel chunk uploaded but not deleted (${manifestKey}): ${err.message}`, cwd);
  }
  hookLog(HOOK_FILE, null, 'result', formatUploadResultLine(manifestKey, result), cwd);
  return { success: true, reason: null };
}

/**
 * Open this run's blocked-chunk state (FR-3, otel-blocked.js) for the listed chunks and log a
 * re-spread (hook version or server URL change) and the dropped records of vanished chunks.
 * @param {string} otelDir
 * @param {{ sessionId: string, name: string, filePath: string }[]} chunks - every chunk on disk
 * @param {string} serverUrl
 * @param {string|null} sessionId - for hook.log
 * @param {string|null} cwd
 */
function openBlockedOtelRun(otelDir, chunks, serverUrl, sessionId, cwd) {
  const run = openBlockedRun({ otelDir, hookVersion: getHookVersion(), serverUrl, chunks });
  if (run.respread) {
    hookLog(HOOK_FILE, sessionId, 'result',
      'otel blocked: hook version or server changed — the blocked chunks are re-tried at spread times within 24 h', cwd);
  }
  if (run.droppedMissing > 0) {
    hookLog(HOOK_FILE, sessionId, 'result',
      `otel blocked: dropped ${run.droppedMissing} record(s) of chunks no longer on disk`, cwd);
  }
  return run;
}

/**
 * Close this run's blocked-chunk state: the disk guard (each deletion logged), one atomic write of
 * `otel-blocked.json`, the `blocked: n chunks, x MB, k attempted` summary line (when there are
 * records, attempts or deletions) and the `otel-chunks-blocked` recommendation — upserted with the
 * count, size and guard deletions, removed when there is nothing to report. Upload runs only; the
 * SessionStart path never computes it.
 * @param {ReturnType<typeof openBlockedRun>} run
 * @param {string} serverUrl
 * @param {string|null} sessionId
 * @param {string|null} cwd
 * @returns {ReturnType<ReturnType<typeof openBlockedRun>['finish']>}
 */
function finishBlockedOtelRun(run, serverUrl, sessionId, cwd) {
  const summary = run.finish((level, message) => hookLog(HOOK_FILE, sessionId, level, message, cwd));
  if (summary.active || summary.attempted > 0) {
    hookLog(HOOK_FILE, sessionId, 'result', formatBlockedSummary(summary), cwd);
  }
  const text = blockedRecommendationText({ ...summary, target: formatServerOrigin(serverUrl) });
  if (text) {
    upsertRecommendation(cwd, { rule: BLOCKED_RECOMMENDATION, message: text, detectedAt: new Date().toISOString() });
  } else {
    removeRecommendation(cwd, BLOCKED_RECOMMENDATION);
  }
  return summary;
}

/**
 * `--otel-sweep` mode: ship the OTEL chunks the receiver wrote after the
 * session's last `Stop`, so the telemetry tail of a session is not stranded until the next session
 * in this project runs.
 *
 * Spawned detached by the receiver once a minute of quiet passes with chunks on disk, and once more
 * on idle exit. Deliberately minimal: no manifest read or write, no otel prune, no receiver re-arm,
 * no other namespace. It takes the project's upload lock with the short `Stop` budget; a busy lock
 * means a real upload run is already in progress (and will ship these chunks), so it just exits —
 * the receiver retries on its next quiet tick anyway.
 *
 * Blocked chunks (FR-3, otel-blocked.js): a recorded chunk is attempted only when due (≤ 20 per
 * run, earliest due first); a chunk blocked again — or for the first time — is (re)recorded and
 * counted in the `blocked` bucket, never as a retryable or permanent failure. The run ends with the
 * disk guard, one atomic write of `otel-blocked.json`, the `blocked:` summary line and the
 * `otel-chunks-blocked` recommendation.
 *
 * @param {string|null} cwd - the project's git root, passed by the receiver as `--cwd`
 * @returns {Promise<{ uploaded: number, retryableFailures: number, permanentFailures: number,
 *   blocked: number, aborted: boolean }>} the DD-9 run result; the `--otel-sweep` branch of
 *   `main()` ignores it
 */
async function runOtelSweep(cwd) {
  const out = { uploaded: 0, retryableFailures: 0, permanentFailures: 0, blocked: 0, aborted: false };
  if (!cwd) {
    hookLog(HOOK_FILE, null, 'result', 'otel-sweep: exit, no --cwd given', null);
    return out;
  }

  // The receiver that spawned this sweep may have been started by another project's session, so
  // its CLAUDE_PROJECT_DIR says nothing about `--cwd`'s repo (FR-19, hook 3.5.0): the explicit
  // `--cwd` decides the installed root here.
  delete process.env.CLAUDE_PROJECT_DIR;
  const config = loadConfig(cwd);
  const serverUrl = (config.serverUrl || '').trim().replace(/\/$/, '');
  const apiKey = (config.apiKey || '').trim();
  if (!serverUrl || !apiKey) {
    return out; // quiet: an unconfigured project is not an error for a background sweep
  }

  const telemetryDir = resolveTelemetryDir(cwd, config);
  const lockResult = await acquireUploadLockWithWait(
    telemetryDir, 2 * config.sendLogsOnPromptTimeoutMs, LOCK_WAIT_STOP_MS, LOCK_POLL_INTERVAL_MS);
  if (!lockResult.acquired) {
    hookLog(HOOK_FILE, null, 'result',
      `otel-sweep: skipped, upload lock held (waited ${lockResult.waitedMs}ms`
      + `${lockHolderSuffix(telemetryDir)})`, cwd);
    return out;
  }

  let failed = 0;
  let total = 0;
  try {
    const otelDir = resolveOtelDir(cwd, config);
    // Write order, exactly as the Stop path ships them (see `listOtelChunks`).
    const allChunks = listOtelChunks(otelDir);
    const blockedRun = openBlockedOtelRun(otelDir, allChunks, serverUrl, null, cwd);
    // Recorded chunks that are not due this run are not attempted (FR-3).
    const chunks = allChunks.filter((c) => {
      if (!blockedRun.skip(chunkKey(c.sessionId, c.name))) return true;
      out.blocked++;
      return false;
    });
    total = chunks.length;
    try {
      for (let i = 0; i < chunks.length; i++) {
        const result = await uploadOtelChunkNoManifest(
          chunks[i], serverUrl, apiKey, config.sendLogsTimeoutMs, cwd, telemetryDir);
        const isBlocked = blockedRun.onResult(chunkKey(chunks[i].sessionId, chunks[i].name), result, chunks[i].size);
        if (result.success) {
          out.uploaded++;
          continue;
        }
        failed++;
        if (isBlocked) out.blocked++;
        else if (isRetryableUploadFailure(result)) out.retryableFailures++;
        else out.permanentFailures++;
        if (result.unreachable) {
          // DD-13: stop at the first unreachable result; the chunks stay on disk for the next run.
          out.aborted = true;
          hookLog(HOOK_FILE, null, 'result', formatAbortedLine(result, chunks.length - i), cwd);
          break;
        }
      }
    } finally {
      finishBlockedOtelRun(blockedRun, serverUrl, null, cwd);
    }
  } finally {
    releaseUploadLock(telemetryDir);
  }

  hookLog(HOOK_FILE, null, 'result',
    `otel-sweep done: uploaded=${out.uploaded} failed=${failed} total=${total}`
    + ` target=${formatServerOrigin(serverUrl)}`, cwd);
  return out;
}

// The endpoint keys whose value tells whether a settings scope points Claude Code's exporter at an
// Artisyn receiver (any loopback port).
const OTEL_STATUS_ENDPOINT_KEYS = [
  SIGNAL_ENDPOINT_KEYS.logs, SIGNAL_ENDPOINT_KEYS.metrics, SIGNAL_ENDPOINT_KEYS.spans, GENERIC_ENDPOINT_KEY,
];

/**
 * Whether a scope's `env` sets any OTLP endpoint to an Artisyn (loopback) receiver.
 * @param {Record<string, string>|null} env
 * @returns {boolean}
 */
function scopeHasArtisynEndpoint(env) {
  if (!env || typeof env !== 'object') return false;
  return OTEL_STATUS_ENDPOINT_KEYS.some((key) => isArtisynEndpoint(env[key], null));
}

/**
 * The DD-15 "why" inputs of `deriveReason`: managed settings, the effective config (DD-14) and the
 * Claude Code version (DD-13). Read only when an `otel-status` is actually about to be written —
 * the managed read shells out on win32/darwin. Never throws.
 * @param {string|null} cwd
 * @param {string|null} transcriptPath
 * @returns {{ managed: { pinnedSignals?: string[], disabledSignals?: string[] }|null,
 *   userHasArtisynEndpoint: boolean, projectHasArtisynEndpoint: boolean,
 *   effectiveHasArtisynEndpoint: boolean, claudeVersion: string|null }}
 */
function readOtelStatusContext(cwd, transcriptPath) {
  const out = {
    managed: null,
    userHasArtisynEndpoint: false,
    projectHasArtisynEndpoint: false,
    effectiveHasArtisynEndpoint: false,
    claudeVersion: null,
  };
  try {
    out.claudeVersion = resolveClaudeVersion({ transcriptPath }).version;
  } catch {
    // unknown version
  }
  try {
    const managed = readManagedOtel();
    out.managed = managed;
    const { scopes } = loadOtelScopes(cwd, { managed });
    const effective = resolveEffectiveOtel(scopes, out.claudeVersion);
    out.userHasArtisynEndpoint = scopeHasArtisynEndpoint(scopes.user);
    out.projectHasArtisynEndpoint = scopeHasArtisynEndpoint(scopes.local) || scopeHasArtisynEndpoint(scopes.project);
    out.effectiveHasArtisynEndpoint = Object.values(effective.effective)
      .some((hit) => isArtisynEndpoint(hit.value, null))
      || isArtisynEndpoint(process.env[SIGNAL_ENDPOINT_KEYS.logs], null);
  } catch {
    // reason falls back to `unknown`/`not-configured` on whatever was read
  }
  return out;
}

/**
 * Stop / SessionEnd (DD-15, DD-16): ask the shared receiver what it got for this session, and append
 * one `otel-status` event to the session's artisyn log when the write rule says so — once, and
 * again only when the state improves. Each written event also gets one `hook.log` line.
 *
 * Legacy mode (DD-6 fallback, no `~/.artisyn/otel/port.json`): the per-project receiver has no
 * session-status route, so a `detail: 'legacy-receiver'` event with zero counts is written at
 * SessionEnd only.
 *
 * Gated on `otelEnabled` and a session id. Never throws.
 * @param {'stop'|'session-end'} phase
 * @param {Record<string, *>} config
 * @param {string|null} sessionId
 * @param {string|null} cwd
 * @param {string|null} transcriptPath
 */
async function maybeWriteOtelStatus(phase, config, sessionId, cwd, transcriptPath) {
  if (!config || !config.otelEnabled || !sessionId) return;
  try {
    const prev = readOtelStatusMark(sessionId, cwd);
    // `ok` is the best state there is — nothing could improve it, so skip the receiver round trip.
    if (prev && prev.state === 'ok') return;

    const { mode, port } = resolveOtelPort(config, process.env, cwd, { warn: false, sessionId });
    if (mode === 'legacy' && phase !== 'session-end') return;

    const status = mode === 'legacy' ? { legacy: true } : await queryOtelSessionStatus(port, sessionId);
    const signals = { logs: true, metrics: true, spans: config.otelTraces === true };
    const answered = !status.legacy && !status.unreachable && !status.unsupported;
    const received = answered ? status.received : { logs: 0, metrics: 0, spans: 0 };
    if (!shouldWriteStatus(phase, prev, { state: deriveState(received, signals), received })) return;

    const event = buildOtelStatusEvent({
      sessionId,
      status,
      signals,
      ...readOtelStatusContext(cwd, transcriptPath),
      hookVersion: getHookVersion(),
    });
    // `session_id` too: `writeTelemetry` names the file after it, like every other artisyn line.
    const written = writeTelemetry({ ...event, session_id: sessionId },
      resolveTelemetryDir(cwd, config), { compact: isCompactJson(config) });
    if (!written) return;
    writeOtelStatusMark(sessionId, event.state, cwd);
    hookLog(HOOK_FILE, sessionId, 'result',
      `otel-status state=${event.state} reason=${event.reason ?? 'null'} detail=${event.detail ?? 'null'}`
      + ` received=${event.received.logs}/${event.received.metrics}/${event.received.spans} phase=${phase}`, cwd);
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'error', `otel-status failed: ${err.message}`, cwd);
  }
}

/** Set once `main()` takes the `--run-job` branch, so an unhandled error exits as a crash. */
let runJobMode = false;

/** The `JOB_EXIT` name of an exit code, for `hook.log` lines. */
function jobExitName(code) {
  return Object.keys(JOB_EXIT).find((k) => JOB_EXIT[k] === code) || String(code);
}

/** Delete a finished / dropped job and its claim (both may already be gone). */
function deleteJob(jobPath) {
  try { fs.unlinkSync(jobPath); } catch { /* already gone */ }
  releaseClaim(jobPath);
}

/** The `cwd` of a (possibly invalid) job, or null. */
function jobCwdOf(job) {
  return job && typeof job.cwd === 'string' && job.cwd ? job.cwd : null;
}

/** The `sessionId` of a (possibly invalid) job, or null. */
function jobSidOf(job) {
  return job && typeof job.sessionId === 'string' && job.sessionId ? job.sessionId : null;
}

/** The `maybeWriteOtelStatus` phase of a job's run. */
function jobOtelPhase(job) {
  return job && job.trigger === 'stop' ? 'stop' : 'session-end';
}

/**
 * Move a job to `failed/` (DD-9): the `failed/` record, a `job failed:` `hook.log` line and the
 * `upload-jobs-failed` recommendation naming how many jobs of this repo are in `failed/`. The
 * recommendation needs the job's repo, so an unparsable job only gets the record and the line.
 * Never throws.
 * @param {string} jobPath
 * @param {Record<string, *>|null} job
 * @param {string} reason
 */
function failJob(jobPath, job, reason) {
  const cwd = jobCwdOf(job);
  try {
    moveJobToFailed(jobPath, job, reason);
    hookLog(HOOK_FILE, jobSidOf(job), 'error', `job failed: ${path.basename(jobPath)} reason=${reason}`, cwd);
    if (!cwd || !fs.existsSync(cwd)) return;
    const count = Math.max(1,
      typeof job.telemetryDir === 'string' && job.telemetryDir ? countFailedJobs(job.telemetryDir) : 0);
    upsertRecommendation(cwd, {
      rule: 'upload-jobs-failed',
      message: `${count} upload job${count === 1 ? '' : 's'} of this repo failed and ${count === 1 ? 'is' : 'are'}`
        + ' kept in ~/.artisyn/upload/failed/ — the files stay unsent until the next successful full upload'
        + ' (see the "job failed:" lines in hook.log)',
      detectedAt: new Date().toISOString(),
    });
  } catch (err) {
    hookLog(HOOK_FILE, jobSidOf(job), 'error', `job failed: ${path.basename(jobPath)} could not be recorded: ${err.message}`, cwd);
  }
}

/**
 * DD-9 `failed/` cleanup after a full scan whose outcome is `done`: that scan just uploaded every
 * file the `failed/` jobs of this repo stood for, so drop them and the `upload-jobs-failed`
 * recommendation. Never throws.
 * @param {string|null} cwd
 * @param {string} telemetryDir
 * @param {string|null} sessionId
 */
function clearFailedJobs(cwd, telemetryDir, sessionId) {
  try {
    let cleared = 0;
    for (const entry of listFailedJobsForRepo(telemetryDir)) {
      try {
        fs.unlinkSync(entry.path);
        cleared++;
      } catch { /* already gone */ }
    }
    if (cleared > 0) {
      hookLog(HOOK_FILE, sessionId, 'result', `failed jobs cleared: ${cleared} (re-uploaded by this full scan)`, cwd);
    }
    removeRecommendation(cwd, 'upload-jobs-failed');
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'error', `failed jobs cleanup failed: ${err.message}`, cwd);
  }
}

/**
 * DD-9 step 10 `retryable`: rewrite a claimed job atomically with `attempts+1`,
 * `nextAttemptAt = now + backoffMs(attempts+1)` and `lastError`, then release its claim.
 * @param {string} jobPath
 * @param {Record<string, *>} job
 * @param {string} lastError
 * @param {number} now
 * @returns {number} the job's `nextAttemptAt`
 */
function rescheduleJob(jobPath, job, lastError, now) {
  const attempts = (Number.isInteger(job.attempts) ? job.attempts : 0) + 1;
  const nextAttemptAt = now + backoffMs(attempts);
  writeJobAtomic(path.dirname(jobPath), path.basename(jobPath), { ...job, attempts, nextAttemptAt, lastError });
  releaseClaim(jobPath);
  return nextAttemptAt;
}

/**
 * DD-9 step 9: `'wx'`-claim every other runnable `stop` job of the same `telemetryDir`, so one full
 * scan serves them all. A job that is invalid, of a newer contract or over its limits is left for
 * its own run.
 * @param {string} jobPath - the job this run already claimed
 * @param {Record<string, *>} job
 * @param {number} now
 * @returns {Array<{ path: string, name: string, job: Record<string, *> }>}
 */
function claimCoalescedStopJobs(jobPath, job, now) {
  const ownName = path.basename(jobPath);
  const claimed = [];
  for (const entry of listJobsForRepo(job.telemetryDir)) {
    if (entry.trigger !== 'stop' || entry.name === ownName) continue;
    if (!validateJob(entry.job).ok || entry.job.trigger !== 'stop') continue;
    if (entry.job.uploaderContract > UPLOAD_CONTRACT || jobLimitReason(entry.job, now)) continue;
    if (claimJob(entry.path, { now })) claimed.push({ path: entry.path, name: entry.name, job: entry.job });
  }
  return claimed;
}

/**
 * DD-11 stuck-job takeover for an in-process `Stop` that holds the per-repo lock: claim every stuck
 * job of this repo (a newer contract's jobs are left alone). Never throws.
 * @param {string} telemetryDir
 * @returns {Array<{ path: string, name: string, job: Record<string, *> }>}
 */
function claimStuckJobs(telemetryDir) {
  const claimed = [];
  try {
    const now = Date.now();
    for (const entry of listStuckJobs(telemetryDir, now)) {
      if (!validateJob(entry.job).ok || entry.job.uploaderContract > UPLOAD_CONTRACT) continue;
      if (claimJob(entry.path, { now })) claimed.push({ path: entry.path, name: entry.name, job: entry.job });
    }
  } catch { /* a takeover is best-effort */ }
  return claimed;
}

/**
 * `--run-job <jobPath>` (DD-5, DD-9): run one queued upload job as the shared receiver's uploader and
 * return its DD-5 exit code. Never throws for an expected condition.
 *
 * A `session-end` job runs the scoped flush of its session; a `stop` job coalesces every other
 * runnable `stop` job of the same repo into one full scan (`runUpload`). The outcome applies to every
 * claimed job: `done` deletes them (and, after a full scan, clears this repo's `failed/` jobs),
 * `retryable` rewrites them with the next backoff, `permanent` moves them to `failed/`.
 *
 * @param {string|null} jobPath
 * @returns {Promise<number>} a `JOB_EXIT` code
 */
async function runJob(jobPath) {
  const name = jobPath ? path.basename(jobPath) : '<none>';
  /** @type {Record<string, *>|null} */
  let job = null;
  const logCwd = () => (job && typeof job.cwd === 'string' ? job.cwd : null);
  const logSid = () => (job && typeof job.sessionId === 'string' && job.sessionId ? job.sessionId : null);
  const finish = (code, detail) => {
    hookLog(HOOK_FILE, logSid(), code === JOB_EXIT.done ? 'result' : 'warn',
      `run-job ${jobExitName(code)}: ${name} (${detail})`, logCwd());
    return code;
  };

  if (!jobPath) return finish(JOB_EXIT.permanent, 'no job path given');

  // Step 1 — read and validate. A job that is already gone was finished by another run.
  let raw;
  try {
    raw = fs.readFileSync(jobPath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return finish(JOB_EXIT.done, 'job file is gone, nothing to do');
    return finish(JOB_EXIT.busy, `cannot read job: ${err.message}`);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const validation = validateJob(parsed);
  if (!validation.ok) {
    const reason = parsed === null ? 'invalid-json' : validation.reason;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) job = parsed;
    failJob(jobPath, job, reason);
    return finish(JOB_EXIT.permanent, `invalid job: ${reason}`);
  }
  job = parsed;
  hookLog(HOOK_FILE, logSid(), 'activate', `run-job start: ${name}`, logCwd());

  // Step 2 — the repo or its telemetry dir is gone: nothing left to upload from.
  if (!fs.existsSync(job.cwd) || !fs.existsSync(job.telemetryDir)) {
    deleteJob(jobPath);
    return finish(JOB_EXIT.dropped, `repo or telemetry dir is gone: cwd=${job.cwd} telemetryDir=${job.telemetryDir}`);
  }

  // Step 3 — over age or out of attempts: give up on the job (its files stay unmanifested, DD-12).
  const limitReason = jobLimitReason(job, Date.now());
  if (limitReason) {
    failJob(jobPath, job, limitReason);
    return finish(JOB_EXIT.permanent, `${limitReason}: attempts=${job.attempts} createdAt=${job.createdAt}`);
  }

  // Step 4 — claim.
  if (!claimJob(jobPath)) return finish(JOB_EXIT.busy, 'claimed by a live run');

  /** Every job this run holds a claim on (this one, plus the coalesced `stop` jobs). */
  let claimed = [{ path: jobPath, name, job }];
  let lockHeld = false;
  let telemetryDir = null;
  try {
    // Step 5 — the job's env, then the repo config (the API key is never in the job).
    applyJobEnv(job.env);
    const config = loadConfig(job.cwd);
    const serverUrl = (config.serverUrl || '').trim().replace(/\/$/, '');
    const apiKey = (config.apiKey || '').trim();
    if (!serverUrl || !apiKey) {
      deleteJob(jobPath);
      return finish(JOB_EXIT.done, 'serverUrl or apiKey not configured');
    }
    telemetryDir = job.telemetryDir;

    // Step 6 — the per-repo upload lock, with the short `Stop` budget.
    const lockResult = await acquireUploadLockWithWait(
      telemetryDir, 2 * config.sendLogsOnPromptTimeoutMs, LOCK_WAIT_STOP_MS, LOCK_POLL_INTERVAL_MS);
    if (!lockResult.acquired) {
      releaseClaim(jobPath);
      return finish(JOB_EXIT.busy,
        `upload lock held (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`);
    }
    lockHeld = true;

    // Step 9 (claim part) — a `stop` job takes every other runnable `stop` job of this repo along.
    const isStop = job.trigger === 'stop';
    if (isStop) {
      claimed = claimed.concat(claimCoalescedStopJobs(jobPath, job, Date.now()));
      claimed.sort((a, b) => (Date.parse(a.job.createdAt) - Date.parse(b.job.createdAt))
        || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      if (claimed.length > 1) {
        hookLog(HOOK_FILE, logSid(), 'result',
          `run-job coalesced ${claimed.length} stop jobs: ${claimed.map((c) => c.name).join(', ')}`, logCwd());
      }
    }

    // Step 7 — each claimed job's `otel-status` line, before the upload picks the artisyn file up.
    for (const c of claimed) {
      await maybeWriteOtelStatus(jobOtelPhase(c.job), config, jobSidOf(c.job), c.job.cwd, c.job.transcriptPath);
    }

    // Step 8 — the scoped `SessionEnd` flush; step 9 — one full scan with the newest job's session
    // as the current one.
    const result = isStop
      ? await runUpload(job.cwd, jobSidOf(claimed[claimed.length - 1].job), serverUrl, apiKey,
        config.sendLogsTimeoutMs, telemetryDir, config, 'job', 0)
      : await runSessionEndFlush(
        job.cwd, job.sessionId || null, serverUrl, apiKey, config.sendLogsTimeoutMs, telemetryDir);

    // Step 10 — classify (DD-12) and apply the outcome to every claimed job.
    const outcome = classifyRunOutcome(result);
    const detail = `uploaded=${result.uploaded} retryable=${result.retryableFailures}`
      + ` permanent=${result.permanentFailures}`
      + (result.blocked > 0 ? ` blocked=${result.blocked}` : '')
      + ` aborted=${result.aborted}`
      + (claimed.length > 1 ? ` jobs=${claimed.length}` : '');
    if (outcome === 'done') {
      for (const c of claimed) deleteJob(c.path);
      if (isStop) clearFailedJobs(job.cwd, telemetryDir, logSid());
      return finish(JOB_EXIT.done, detail);
    }
    if (outcome === 'retryable') {
      const now = Date.now();
      let nextAttemptAt = null;
      for (const c of claimed) {
        const next = rescheduleJob(c.path, c.job, `retryable: ${detail}`, now);
        if (c.path === jobPath) nextAttemptAt = next;
      }
      return finish(JOB_EXIT.retryable, `${detail} nextAttemptAt=${new Date(nextAttemptAt).toISOString()}`);
    }
    for (const c of claimed) failJob(c.path, c.job, 'upload-rejected');
    return finish(JOB_EXIT.permanent, detail);
  } finally {
    // Step 11.
    if (lockHeld && telemetryDir) releaseUploadLock(telemetryDir);
  }
}

/** Milliseconds since this process started — the `elapsedMs` of a DD-7 `queued` line. */
function elapsedSinceStartMs() {
  return Math.round(process.uptime() * 1000);
}

/**
 * Write one upload job (DD-3, DD-4) for the shared receiver into `~/.artisyn/upload/queue/`.
 * Never throws.
 * @param {{ trigger: string, sessionId: string|null, cwd: string|null, config: Record<string, *>,
 *   transcriptPath: string|null, hookEvent: string }} input
 * @returns {{ name: string, gitRoot: string, uploader: string }|null} the job file name plus the
 *   job's `gitRoot` / `uploader` (named on the `queued:` line), or null when it could not be written
 */
function enqueueUploadJob({ trigger, sessionId, cwd, config, transcriptPath, hookEvent }) {
  try {
    const now = Date.now();
    const jobCwd = cwd || process.cwd();
    const uploader = path.resolve(__filename);
    const gitRoot = getGitRoot(jobCwd);
    const job = buildJob({
      sessionId: sessionId || '',
      trigger,
      now,
      hookVersion: getHookVersion() || undefined,
      uploader,
      cwd: jobCwd,
      gitRoot,
      telemetryDir: resolveTelemetryDir(cwd, config),
      transcriptPath,
      hookEvent,
      serverUrl: (config.serverUrl || '').trim().replace(/\/$/, '') || null,
      env: process.env,
    });
    const name = buildJobName({ sessionId: sessionId || '', trigger, now });
    return writeJobAtomic(queueDir(), name, job) ? { name, gitRoot, uploader } : null;
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'error', `upload job could not be written: ${err.message}`, cwd);
    return null;
  }
}

/**
 * DD-7 receiver spawn on a non-`queue` hand-off decision: when the heartbeat is not fresh and no
 * such spawn happened within `RECEIVER_SPAWN_THROTTLE_MS`, launch this plugin's shared receiver (no
 * hello) so later jobs have an uploader again. Shared mode only (`spawnSharedReceiverNoHello`).
 * Never throws and never waits for the receiver.
 * @param {Record<string, *>} config
 * @param {string|null} cwd
 * @param {string|null} sessionId
 * @returns {boolean} whether a spawn was dispatched
 */
function maybeSpawnUploadReceiver(config, cwd, sessionId) {
  try {
    const now = Date.now();
    if (isHeartbeatFresh(readHeartbeat(), now)) return false;
    if (!shouldSpawnReceiver(now)) return false;
    if (!spawnSharedReceiverNoHello(config, cwd, HOOK_FILE, sessionId)) return false;
    markReceiverSpawn(now);
    hookLog(HOOK_FILE, sessionId, 'result', 'receiver: spawned for upload queue', cwd);
    return true;
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'error', `receiver spawn for upload queue failed: ${err.message}`, cwd);
    return false;
  }
}

async function main() {
  // `--otel-sweep` is a receiver-spawned background run with no hook payload on stdin — branch
  // before the stdin read so it never blocks on, or misparses, an absent payload.
  const sweepArgs = parseOtelSweepArgs(process.argv);
  if (sweepArgs) {
    await runOtelSweep(sweepArgs.cwd);
    process.exit(0);
  }

  // `--run-job <jobPath>` (DD-5): the shared receiver runs one queued upload job. No stdin either.
  const runJobArgs = parseRunJobArgs(process.argv);
  if (runJobArgs) {
    runJobMode = true;
    const code = await runJob(runJobArgs.jobPath);
    process.exit(code);
  }

  // Read stdin
  let input = {};
  let stdinError = null;
  if (!process.stdin.isTTY) {
    try {
      const raw = fs.readFileSync(process.stdin.fd, 'utf8');
      input = raw.trim() ? JSON.parse(raw) : {};
    } catch (err) {
      input = {};
      stdinError = err;
    }
  }
  if (!input || typeof input !== 'object') input = {};

  // Session anchor (hook 4.3.0): resolved before anything is logged. A launch outside any git
  // checkout (CLAUDE_PROJECT_DIR, else the payload cwd, else the process cwd) is a silent no-op
  // (FR-6) — not even the `exit:` lines below are written.
  const anchor = resolveSessionCwd(input.cwd || null);
  if (anchor.noLaunchRepo) process.exit(0);

  if (stdinError) {
    // Exit here rather than falling through with `input = {}`: every main() path must write
    // exactly one hook.log line, and falling through would emit a second one at the event guard
    // below. `cwd` is unknowable when the payload did not parse, so the log dir is resolved from
    // process.cwd() anchored like any payload cwd (the launch repo when it left it).
    hookLog(HOOK_FILE, null, 'warn',
      `exit: stdin unreadable or not JSON: ${stdinError.message} (logDir=${getWorkDirPath(anchor.cwd)})`, anchor.cwd);
    process.exit(0);
  }

  const cwd = anchor.cwd;
  const hookSessionId = input.session_id || null;
  // The directory hookLog writes into (hook-log.js resolves it exactly the same way). Naming it on
  // every main() line is what distinguishes "the hook never ran" from "its lines went to another
  // repo's hook.log" when a payload cwd resolves to an unexpected git root.
  const logDir = getWorkDirPath(cwd);

  const hookEvent = input.hook_event_name;
  if (hookEvent !== 'Stop' && hookEvent !== 'SessionEnd') {
    // Previously a silent `process.exit(0)`, which made "this script produced no hook.log lines
    // at all" indistinguishable from a crash on require or a hook that never fired.
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `exit: hook_event_name=${hookEvent || '<none>'} is not Stop/SessionEnd (logDir=${logDir})`, cwd);
    process.exit(0);
  }

  hookLog(HOOK_FILE, hookSessionId, 'activate', `${hookEvent} event received (logDir=${logDir})`, cwd);
  logSessionMove(anchor, HOOK_FILE, hookSessionId);

  const config = loadConfig(cwd, { sessionId: hookSessionId });
  const serverUrl = (config.serverUrl || '').trim().replace(/\/$/, '');
  const apiKey = (config.apiKey || '').trim();
  const timeoutMs = config.sendLogsTimeoutMs;
  const isSessionEnd = hookEvent === 'SessionEnd';
  const transcriptPath = input.transcript_path || null;

  // DD-7: a `Stop` or `SessionEnd` with uploading configured hands its upload to the shared
  // receiver when its heartbeat is fresh — write one job (`stop` / `session-end`) and exit, with no
  // re-arm, no `otel-status` (the job run writes it) and no upload. Otherwise it falls back to the
  // in-process path below (`in-process-stop`: today's full scan plus the DD-11 takeover;
  // `session-end-fallback`: the bounded scoped flush), after (re)spawning the receiver so later
  // jobs have an uploader again.
  if (serverUrl && apiKey) {
    const decision = decideHandOff({
      event: hookEvent,
      heartbeat: readHeartbeat(),
      queueDirUsable: isQueueDirUsable(),
      now: Date.now(),
    });
    if (decision === 'queue') {
      const queued = enqueueUploadJob({
        trigger: isSessionEnd ? 'session-end' : 'stop',
        sessionId: hookSessionId, cwd, config, transcriptPath, hookEvent,
      });
      if (queued) {
        hookLog(HOOK_FILE, hookSessionId, 'result',
          `queued: job=${queued.name} gitRoot=${queued.gitRoot} uploader=${queued.uploader} ` +
          `elapsedMs=${elapsedSinceStartMs()}`, cwd);
        process.exit(0);
      }
      // The job write failed although the dir looked usable — fall back to the in-process run.
    } else {
      maybeSpawnUploadReceiver(config, cwd, hookSessionId);
    }
  }

  // Re-arm the OTEL receiver at the END of a prompt turn — deliberately before the serverUrl/apiKey
  // check and the upload lock below, so a project that has telemetry enabled but uploading
  // unconfigured (or whose upload is currently locked) still keeps its receiver alive.
  //
  // This is the moment that matters most: the turn's telemetry has just been flushed and the next
  // turn is about to start, so a receiver that died during the turn is revived before it can lose
  // any more. `gitContext` is passed as null on purpose — buildOwnerPayload resolves the git root
  // itself from cwd, and the receiver's owner check compares only that root, so this avoids the
  // four git subprocesses a full getGitContext() would cost on every Stop.
  await maybeReArmOtelSession(config, hookSessionId, cwd, null, HOOK_FILE);

  // DD-15/DD-16: the per-session `otel-status` line, appended to this session's artisyn log before
  // this Stop's / SessionEnd's upload below picks the file up. Never fails the hook.
  await maybeWriteOtelStatus(isSessionEnd ? 'session-end' : 'stop',
    config, hookSessionId, cwd, transcriptPath);

  if (!serverUrl || !apiKey) {
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `exit: serverUrl or apiKey not configured (logDir=${logDir})`, cwd);
    process.exit(0);
  }

  const telemetryDir = resolveTelemetryDir(cwd, config);

  // A `Stop` run blocks the interactive turn ("Uploading logs..."), so it waits only briefly for a
  // contending run and otherwise defers to the next trigger. The `SessionEnd` fallback waits a little
  // longer (`LOCK_WAIT_SESSION_END_MS`, DD-7) and, when the lock stays busy, leaves a job in the
  // upload queue for the shared receiver instead of stranding the session's own files.
  const lockWaitMs = isSessionEnd ? LOCK_WAIT_SESSION_END_MS : LOCK_WAIT_STOP_MS;

  const lockResult = await acquireUploadLockWithWait(
    telemetryDir, 2 * config.sendLogsOnPromptTimeoutMs, lockWaitMs, LOCK_POLL_INTERVAL_MS);
  if (!lockResult.acquired) {
    if (isSessionEnd && isQueueDirUsable()) {
      const queued = enqueueUploadJob({
        trigger: 'session-end', sessionId: hookSessionId, cwd, config, transcriptPath, hookEvent,
      });
      if (queued) {
        hookLog(HOOK_FILE, hookSessionId, 'result',
          `queued (fallback): lock busy job=${queued.name} (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`, cwd);
        process.exit(0);
      }
    }
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `skipped: upload lock held (waited ${lockResult.waitedMs}ms${lockHolderSuffix(telemetryDir)})`, cwd);
    process.exit(0);
  }

  try {
    if (isSessionEnd) {
      // Claude Code may kill a SessionEnd hook before it logs anything else; this line makes such a
      // killed holder visible next to the `skipped: upload lock held (… holder pid=…)` it causes.
      hookLog(HOOK_FILE, hookSessionId, 'result',
        `session-end flush: upload lock taken (pid=${process.pid}, waited ${lockResult.waitedMs}ms)`, cwd);
      await runSessionEndFlush(cwd, hookSessionId, serverUrl, apiKey, timeoutMs, telemetryDir);
    } else {
      // DD-11: with the lock held, take over this repo's stuck jobs — the full scan below covers
      // every session of the repo, so their uploads happen here.
      const takenOver = claimStuckJobs(telemetryDir);
      for (const t of takenOver) {
        await maybeWriteOtelStatus(jobOtelPhase(t.job), config, jobSidOf(t.job), t.job.cwd, t.job.transcriptPath);
      }
      if (takenOver.length > 0) {
        hookLog(HOOK_FILE, hookSessionId, 'result',
          `stuck jobs taken over: ${takenOver.length} (${takenOver.map((t) => t.name).join(', ')})`, cwd);
      }
      let result = null;
      try {
        result = await runUpload(cwd, hookSessionId, serverUrl, apiKey, timeoutMs, telemetryDir, config,
          'in-process', takenOver.length);
      } finally {
        // A run that never finished (threw or aborted) leaves the jobs for the receiver or the next Stop.
        for (const t of takenOver) {
          if (result && !result.aborted) deleteJob(t.path);
          else releaseClaim(t.path);
        }
      }
      if (classifyRunOutcome(result) === 'done') clearFailedJobs(cwd, telemetryDir, hookSessionId);
    }
  } finally {
    releaseUploadLock(telemetryDir);
  }
  process.exit(0);
}

/**
 * Format the `hook.log` `result` message for a successful upload.
 *
 * Reports both counts — what the file weighs and what actually crossed the wire — so a slow upload
 * can be attributed to size vs. request count without re-running anything. An upload that had to
 * fall back to plain after the peer rejected a gzipped body is marked, since that is the one case
 * where the wire cost is higher than this hook version normally produces.
 *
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
 * DD-12: a failed file is retryable when its `statusCode` is null (network error or timeout), ≥ 500
 * or 429, or when the caller marked it `retryable` (a local read error); any other failure (another
 * 4xx, a config error without a status) is permanent.
 * @param {{ statusCode?: number|null, retryable?: boolean }} result
 * @returns {boolean}
 */
function isRetryableUploadFailure(result) {
  if (!result) return false;
  if (result.retryable === true) return true;
  const code = result.statusCode;
  if (code === null) return true;
  return typeof code === 'number' && (code >= 500 || code === 429);
}

/**
 * DD-13: the `aborted:` line a run logs when it stops at the first unreachable result.
 * @param {{ errorCode?: string, reason?: string|null }} result - the unreachable upload result
 * @param {number} left - files not uploaded because of the abort (the failed one included)
 * @returns {string}
 */
function formatAbortedLine(result, left) {
  const why = (result && (result.errorCode || result.reason)) || 'unknown';
  return `aborted: server unreachable (${why}) — ${left} files left for the next run`;
}

/**
 * The `hook.log` line for a DD-25 `sessionDeleted: true` answer. The upload counts as done and is
 * never retried: the session was deleted on the server, which ignores everything sent for it.
 * @param {string} manifestKey
 * @returns {string}
 */
function formatSessionDeletedLine(manifestKey) {
  return `${manifestKey}: session deleted on the server — upload ignored, not retried`;
}

/**
 * The `hook.log` line for the manifest keys forgotten because of DD-25 `failedUploads`.
 * @param {string[]} keys
 * @returns {string}
 */
function formatFailedUploadsLine(keys) {
  return `server reported failed uploads — will re-send: ${keys.join(', ')}`;
}

/**
 * DD-25 feedback on a path that keeps no manifest in memory (the `SessionEnd` flush, the OTEL
 * sweep): forget each `failedUploads` entry's keys in both manifest files so the next `Stop` scan
 * re-sends them, and log `sessionDeleted`. The caller holds `.upload.lock`. Never throws.
 * @param {string} telemetryDir
 * @param {{ failedUploads?: Array<{sessionId: string, type: string}>, sessionDeleted?: true }} result
 * @param {string} manifestKey - the upload this result belongs to (kept in the manifest)
 * @param {string|null} sessionId
 * @param {string|null} cwd
 */
function applyScopedUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd) {
  if (result && result.sessionDeleted === true) {
    hookLog(HOOK_FILE, sessionId, 'result', formatSessionDeletedLine(manifestKey), cwd);
  }
  if (!result || !Array.isArray(result.failedUploads) || result.failedUploads.length === 0) return;
  try {
    const removed = forgetFailedUploads(telemetryDir, result.failedUploads, manifestKey);
    if (removed.length > 0) hookLog(HOOK_FILE, sessionId, 'result', formatFailedUploadsLine(removed), cwd);
  } catch (err) {
    hookLog(HOOK_FILE, sessionId, 'warn', `failed uploads not forgotten in the manifest: ${err.message}`, cwd);
  }
}

/**
 * The `SessionEnd` flush — upload just this session's own `artisyn` and `claude` files, plus its
 * `tool-calls` upload when the CLI tool wrapper recorded anything (`collectScopedFiles`).
 *
 * Deliberately *not* the full `runUpload()` scan: this fires as the session is tearing down, so it
 * must stay short and bounded. The full multi-session scan, manifest bookkeeping, context-injection
 * prepends, `hook-status` reporting and otel prune all stay on the `Stop` path.
 *
 * Like `prompt-upload-hook.js` this records at most ONE manifest entry (DD-26 scoped-path
 * recording): after a 201 for the ending session's own `claude` transcript, and only when
 * `sanitizeNdjson` would drop no line of it, its key goes into both manifests with the read size
 * and the pre-read mtime, so the next `Stop` does not re-send an unchanged transcript. Sanitizing
 * runs here only to detect drops — the raw body is still what is sent, except that binary payloads
 * in a transcript are replaced with stubs (`binary-stub.js`; stripping drops no line, so it does
 * not block the recording). Nothing else is recorded:
 * never the `artisyn` file (the full scan's body carries prepends this flush does not), never
 * `tool-calls`. The server's upsert is idempotent, so any overlap is free.
 *
 * The session's own transcript tries the append path first (`uploadWithAppend`, append state read
 * from the v2 manifest) and records the resulting append state with its entry.
 *
 * @param {string|null} cwd
 * @param {string} sessionId
 * @param {string} serverUrl
 * @param {string} apiKey
 * @param {number} timeoutMs
 * @param {string} telemetryDir
 * OTEL chunks are out of this flush's scope (`collectScopedFiles`), so it never attempts a blocked
 * chunk (FR-3) — the ≤ 20-per-run bound holds trivially — and leaves `otel-blocked.json`, its
 * summary line and the `otel-chunks-blocked` recommendation to the full runs; `blocked` is always 0.
 *
 * @returns {Promise<{ uploaded: number, retryableFailures: number, permanentFailures: number,
 *   blocked: number, aborted: boolean }>} the DD-9 run result (`main()` ignores it; `runJob`
 *   classifies it)
 */
async function runSessionEndFlush(cwd, sessionId, serverUrl, apiKey, timeoutMs, telemetryDir) {
  const out = { uploaded: 0, retryableFailures: 0, permanentFailures: 0, blocked: 0, aborted: false };
  if (!sessionId) {
    hookLog(HOOK_FILE, null, 'result', 'session-end flush: skipped, no session_id in payload', cwd);
    return out;
  }

  const files = collectScopedFiles(cwd, sessionId, telemetryDir);
  let failed = 0;

  for (let i = 0; i < files.length; i++) {
    const { namespace, filePath } = files[i];
    const manifestKey = `${namespace}/${path.basename(filePath)}`;
    const isOwnTranscript = namespace === 'claude' && path.basename(filePath) === `${sessionId}.jsonl`;

    // DD-26: the pre-read mtime of the session's own transcript, for the scoped-path recording.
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
      failed++;
      out.retryableFailures++;
      hookLog(HOOK_FILE, sessionId, 'fail', `${manifestKey}: cannot read file: ${err.message}`, cwd);
      continue;
    }

    const bodyBytes = Buffer.byteLength(body);

    // Append path for the session's own transcript (Design Decisions 18–20); any doubt falls
    // through to the full upload below.
    if (isOwnTranscript) {
      const appended = await uploadWithAppend({
        buf: body,
        state: readScopedAppendState(telemetryDir, sessionId),
        manifestKey, serverUrl, apiKey, namespace, sessionId,
        parentSessionId: null, workflowRunId: null, agentMeta: null,
        timeoutMs, hookSessionId: sessionId, cwd, telemetryDir,
      });
      const recordAppend = (newState) => {
        if (preReadMtimeMs === null) return;
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, bodyBytes, preReadMtimeMs, newState);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, 'warn', `${manifestKey}: manifest not recorded: ${err.message}`, cwd);
        }
      };
      let fallbackReason;
      if (appended.kind === 'none') {
        recordAppend(appended.newState);
        continue;
      } else if (appended.kind === 'appended') {
        applyScopedUploadFeedback(telemetryDir, appended.result, manifestKey, sessionId, cwd);
        hookLog(HOOK_FILE, sessionId, 'result', formatAppendResultLine(manifestKey, appended), cwd);
        if (!failedUploadsIncludeKey(appended.result.failedUploads, manifestKey)) {
          out.uploaded++;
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

    // Binary payloads in a transcript go out as stubs (transcript-binary-stub.md); `body` stays
    // the raw read, which is what the manifest and the append state below describe.
    const sendBody = stripUploadBody(namespace, body).body;
    const sendBytes = sendBody.length;
    const result = sendBytes > CHUNK_SIZE_BYTES
      ? await uploadFileChunked(serverUrl, apiKey, namespace, sessionId, sendBody, timeoutMs, sessionId, cwd, null, null, telemetryDir, manifestKey)
      : await uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, sendBody, timeoutMs, sessionId, cwd, null, null, null, null, telemetryDir);
    // DD-25 feedback (a failed chunked upload can still carry `failedUploads` of earlier chunks).
    applyScopedUploadFeedback(telemetryDir, result, manifestKey, sessionId, cwd);

    if (result.success) {
      out.uploaded++;
      hookLog(HOOK_FILE, sessionId, 'result', `${manifestKey}: uploaded ${(sendBytes / 1024).toFixed(0)} KB`, cwd);
      // DD-26 scoped-path recording. Sanitizing only detects drops here: a body with a dropped
      // line is not what the full scan would send, so it is left for the next `Stop` to record.
      // The append state goes with it (Design Decisions 15, 19): none when the server reported
      // this very file as failed.
      if (isOwnTranscript && preReadMtimeMs !== null && sanitizeNdjson(body).dropped.length === 0) {
        const fullState = failedUploadsIncludeKey(result.failedUploads, manifestKey) ? null : stateAfterFull(body);
        try {
          recordScopedClaudeUpload(telemetryDir, sessionId, bodyBytes, preReadMtimeMs, fullState);
        } catch (err) {
          hookLog(HOOK_FILE, sessionId, 'warn', `${manifestKey}: manifest not recorded: ${err.message}`, cwd);
        }
      }
    } else {
      failed++;
      if (isRetryableUploadFailure(result)) out.retryableFailures++;
      else out.permanentFailures++;
      hookLog(HOOK_FILE, sessionId, 'fail', `${manifestKey}: ${result.reason}`, cwd);
      if (result.unreachable === true) {
        // DD-13: no connection — every remaining file would only pay its own connect timeout.
        out.aborted = true;
        hookLog(HOOK_FILE, sessionId, 'result', formatAbortedLine(result, files.length - i), cwd);
        break;
      }
    }
  }

  hookLog(HOOK_FILE, sessionId, 'result',
    `session-end flush done: uploaded=${out.uploaded} failed=${failed} total=${files.length}`
    + ` target=${formatServerOrigin(serverUrl)}`, cwd);
  return out;
}

/**
 * The full Stop upload run — file scanning, manifest, upload loop, and hook-status
 * reporting. Split out from `main()` so the shared-lock acquire/release can
 * wrap it in a `try/finally` without the trailing `process.exit(0)` (which never returns
 * control to JS, so a `finally` around it would never run) short-circuiting cleanup.
 *
 * `config` is the loaded project config (trailing parameter — older call sites that omit it
 * simply get no otel collection and no otel prune, which is the correct fail-open behaviour).
 *
 * Stops at the first unreachable result (DD-13) and returns the DD-9 run result
 * `{ uploaded, retryableFailures, permanentFailures, aborted }` (classified by `runJob` and by
 * `main()` for the `failed/` cleanup).
 *
 * `mode` (`'in-process'` for a hook-run scan, `'job'` for a `--run-job` run) and `stuckTakenOver`
 * (DD-11) are reported in the `hook-status` event's `uploadQueue` field (DD-16).
 */
async function runUpload(cwd, hookSessionId, serverUrl, apiKey, timeoutMs, telemetryDir, config,
  mode = 'in-process', stuckTakenOver = 0) {
  const manifestPath = path.join(telemetryDir, '.claude-logs.sent');

  // Load both manifests (DD-26): the old size-only one and v2 (size, pre-read mtime, params hash,
  // `tool-calls` fingerprint). The skip test needs both; both are written in the same flush.
  const manifest = readManifest(manifestPath);
  const manifestV2 = readManifestV2(path.join(telemetryDir, MANIFEST_V2_NAME));

  // -------------------------------------------------------------------------
  // §2.1 Artisyn files
  // -------------------------------------------------------------------------
  /** @type {{ namespace: string, sessionId: string, filePath: string, size: number, isCurrentSession: boolean }[]} */
  const filesToProcess = [];

  /**
   * Namespaces whose root was enumerated successfully this run, and whose manifest entries may
   * therefore be pruned against what the scan found (see `pruneManifest()`).
   *
   * This gate is the whole safety of pruning. Pruning is a set difference — "manifest keys the scan
   * did not see" — so a namespace whose root failed to resolve would look completely empty and take
   * every one of its entries with it, re-uploading thousands of files on the next run. A namespace
   * is only added here once its root has actually been read.
   * @type {Set<string>}
   */
  const prunableNamespaces = new Set();

  if (fs.existsSync(telemetryDir)) {
    prunableNamespaces.add('artisyn');
    const artisynFiles = listJsonlFiles(telemetryDir);
    for (const { name, size } of artisynFiles) {
      const sessionId = name.slice(0, -'.jsonl'.length);
      filesToProcess.push({
        namespace: 'artisyn',
        sessionId,
        filePath: path.join(telemetryDir, name),
        size,
        isCurrentSession: hookSessionId !== null && sessionId === hookSessionId,
      });
    }
  }

  // -------------------------------------------------------------------------
  // §2.2 Claude files
  // -------------------------------------------------------------------------
  const claudeProjectsDir = path.join(claudeConfigDir(), 'projects');

  if (fs.existsSync(claudeProjectsDir)) {
    // Find all project slug dirs that belong to this git repo (shared with session-files.js):
    //   • the exact root-project slug
    //   • any slug that starts with root-slug + '-' (subdirectory projects, e.g. root/dist) —
    //     `prefixOnly`, so each transcript in it is kept only when its recorded cwd is inside the
    //     git root (or it records none); an unrelated sibling such as root-other is skipped
    // Fallback: locate by current session ID when no folder has the exact slug.
    const gitRoot = getGitRoot(cwd || process.cwd());
    let projectSlugDirs = [];
    try {
      projectSlugDirs = findProjectSlugDirs(claudeProjectsDir, gitRoot, hookSessionId);
    } catch {
      // skip
    }

    if (projectSlugDirs.length > 0) {
      // Both namespaces come from these directories, so one successful resolve makes both safe to
      // prune. Zero resolved dirs means "could not find this repo's Claude projects folder", which
      // must never be read as "this repo has no claude logs".
      prunableNamespaces.add('claude');
      prunableNamespaces.add('claude-subagent');
    }

    for (const { dir: projectSlugDir, prefixOnly } of projectSlugDirs) {
      // Prefix-only folders: decide per session from its main transcript's cwd (memoised so the
      // subagent files below reuse it); a session dir with no main transcript falls back to each
      // subagent file's own cwd.
      const sessionKept = new Map();
      const keepSession = (sessionName, fallbackFilePath) => {
        if (!prefixOnly) return true;
        if (sessionKept.has(sessionName)) return sessionKept.get(sessionName);
        const mainTranscript = path.join(projectSlugDir, `${sessionName}.jsonl`);
        if (fs.existsSync(mainTranscript)) {
          const kept = transcriptBelongsToRepo(mainTranscript, gitRoot);
          sessionKept.set(sessionName, kept);
          return kept;
        }
        return transcriptBelongsToRepo(fallbackFilePath, gitRoot);
      };

      // Main session files
      const claudeFiles = listJsonlFiles(projectSlugDir);
      for (const { name, size } of claudeFiles) {
        const sessionId = name.slice(0, -'.jsonl'.length);
        if (!keepSession(sessionId, path.join(projectSlugDir, name))) continue;
        filesToProcess.push({
          namespace: 'claude',
          sessionId,
          filePath: path.join(projectSlugDir, name),
          size,
          isCurrentSession: hookSessionId !== null && sessionId === hookSessionId,
          // The root session whose artisyn body carries this transcript's external OKF lines.
          rootSessionId: sessionId,
        });
      }

      // Subagent files: <projectSlugDir>/<session-id>/subagents/<agent-id>.jsonl
      let sessionDirs;
      try {
        sessionDirs = fs
          .readdirSync(projectSlugDir, { withFileTypes: true })
          .filter((e) => e.isDirectory());
      } catch {
        sessionDirs = [];
      }

      for (const sessionDir of sessionDirs) {
        const subagentsDir = path.join(projectSlugDir, sessionDir.name, 'subagents');
        if (!fs.existsSync(subagentsDir)) continue;
        const subagentFiles = listJsonlFiles(subagentsDir);
        for (const { name, size } of subagentFiles) {
          if (!keepSession(sessionDir.name, path.join(subagentsDir, name))) continue;
          const agentId = name.slice(0, -'.jsonl'.length);
          const agentMeta = readAgentMeta(path.join(subagentsDir, `${agentId}.meta.json`));
          const parentSessionId = agentMeta.parentAgentId ? `agent-${agentMeta.parentAgentId}` : sessionDir.name;
          filesToProcess.push({
            namespace: 'claude-subagent',
            sessionId: agentId,
            filePath: path.join(subagentsDir, name),
            size,
            // parent session dir name matches current hook session
            isCurrentSession: hookSessionId !== null && sessionDir.name === hookSessionId,
            manifestKey: `claude-subagent/${sessionDir.name}/${name}`,
            rootSessionId: sessionDir.name,
            parentSessionId,
            agentDescription: agentMeta.description,
            workflowPhase: agentMeta.workflowPhase,
          });
        }

        // Workflow subagent files: subagents/workflows/<wf-id>/agent-*.jsonl
        const workflowsSubdir = path.join(subagentsDir, 'workflows');
        if (fs.existsSync(workflowsSubdir)) {
          let wfDirs = [];
          try {
            wfDirs = fs
              .readdirSync(workflowsSubdir, { withFileTypes: true })
              .filter((e) => e.isDirectory());
          } catch { /* skip */ }
          for (const wfDir of wfDirs) {
            // journal.jsonl is the workflow runtime's own bookkeeping file (one per
            // wf-id folder, one line per completed agent's return value) — it is not
            // an agent transcript and must not be uploaded as a fake claude-subagent.
            const wfAgentFiles = listJsonlFiles(
              path.join(workflowsSubdir, wfDir.name),
            ).filter(({ name: wfName }) => wfName !== 'journal.jsonl');
            for (const { name: wfName, size: wfSize } of wfAgentFiles) {
              if (!keepSession(sessionDir.name, path.join(workflowsSubdir, wfDir.name, wfName))) continue;
              const agentId = wfName.slice(0, -'.jsonl'.length);
              const wfAgentMeta = readAgentMeta(
                path.join(workflowsSubdir, wfDir.name, `${agentId}.meta.json`),
              );
              const parentSessionId = wfAgentMeta.parentAgentId
                ? `agent-${wfAgentMeta.parentAgentId}`
                : sessionDir.name;
              filesToProcess.push({
                namespace: 'claude-subagent',
                sessionId: agentId,
                filePath: path.join(workflowsSubdir, wfDir.name, wfName),
                size: wfSize,
                isCurrentSession: hookSessionId !== null && sessionDir.name === hookSessionId,
                manifestKey: `claude-subagent/${sessionDir.name}/workflows/${wfDir.name}/${wfName}`,
                rootSessionId: sessionDir.name,
                parentSessionId,
                workflowRunId: wfDir.name,
                agentDescription: wfAgentMeta.description,
                workflowPhase: wfAgentMeta.workflowPhase,
              });
            }
          }
        }
      }
    }

    // A session whose transcript is not found never shows up in Log Hub while every upload counter
    // stays clean, so each run says what it resolved. `current=missing` is normal only for a session
    // that keeps no transcript (the hook's own LLM calls).
    const transcripts = filesToProcess.filter((f) => f.namespace === 'claude');
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `claude transcripts: folders=${projectSlugDirs.length}`
      + ` exact=${projectSlugDirs.filter((d) => !d.prefixOnly).length} files=${transcripts.length}`
      + ` current=${transcripts.some((f) => f.isCurrentSession) ? 'found' : 'missing'}`,
      cwd);
  }

  // -------------------------------------------------------------------------
  // §2.3 OTEL files
  // -------------------------------------------------------------------------
  // <telemetryDir>/otel/ belongs to exactly one project — its own receiver is the only
  // writer — so every chunk in it is collected unfiltered: no ownership
  // check, no adoption, no watermark, no tenancy guard.
  //
  // Layout is <otelDir>/<sessionId>/<epochMs>-<seq>.jsonl, one file per inbound OTLP request.
  // Chunks are shipped in write order: the basename starts with a fixed-width epoch-ms stamp and
  // a zero-padded sequence, so a plain lexicographic sort across every session equals time order.
  //
  // Blocked chunks (FR-3): a chunk with a record in `otel-blocked.json` that is not among this
  // run's ≤ 20 due ones is left out of the run (counted in the `blocked` bucket only); its key
  // still counts as seen for the manifest prune.
  /** @type {ReturnType<typeof openBlockedRun>|null} */
  let blockedRun = null;
  /** Manifest keys of blocked chunks left out of this run. */
  const blockedSkippedKeys = new Set();
  let blockedSkipped = 0;
  if (config && config.otelEnabled) {
    const otelDir = resolveOtelDir(cwd, config);
    if (fs.existsSync(otelDir)) prunableNamespaces.add('claude-otel');
    const otelChunks = listOtelChunks(otelDir);
    blockedRun = openBlockedOtelRun(otelDir, otelChunks, serverUrl, hookSessionId, cwd);
    for (const { sessionId, name, size, filePath } of otelChunks) {
      if (blockedRun.skip(chunkKey(sessionId, name))) {
        blockedSkippedKeys.add(`claude-otel/${sessionId}/${name}`);
        blockedSkipped++;
        continue;
      }
      filesToProcess.push({
        namespace: 'claude-otel',
        sessionId,
        filePath,
        size,
        manifestKey: `claude-otel/${sessionId}/${name}`,
        isCurrentSession: hookSessionId !== null && sessionId === hookSessionId,
      });
    }
  }

  // -------------------------------------------------------------------------
  // §2.4 CLI tool-wrap call records (`tool-calls`)
  // -------------------------------------------------------------------------
  // <workDir>/tool-wrap/<sessionId>/ holds the per-call files the CLI tool wrapper wrote
  // (tool-wrap-records.js). Each session is assembled into one NDJSON file and uploaded as log kind
  // `tool-calls`; the server keeps one such log per session, so every upload re-sends the whole set.
  // The old manifest "size" of `tool-calls/<sessionId>` is Σ(size+1) of the source files and the v2
  // entry adds their sha256 fingerprint (`fp`, DD-26), so an unchanged session is skipped without
  // being assembled again while a same-size rewrite is still re-sent. An old server stores the
  // upload as an inert generic log. Fail-open: a failure here never affects the other namespaces.
  try {
    const toolWrapRecords = require('./tool-wrap-records');
    const twWorkDir = getWorkDirPath(cwd);
    const twSessions = toolWrapRecords.listToolWrapSessionsChecked(twWorkDir);
    if (twSessions !== null) {
      prunableNamespaces.add('tool-calls');
      for (const sessionId of twSessions) {
        const size = toolWrapRecords.toolCallsSourceSize(twWorkDir, sessionId);
        if (size === 0) continue;
        const manifestKey = `tool-calls/${sessionId}`;
        const fp = toolWrapRecords.toolCallsFingerprint(twWorkDir, sessionId);
        const { skip } = decideUploadSkip({
          isCurrentArtisyn: false,
          oldSize: manifest.get(manifestKey),
          v2: manifestV2.get(manifestKey),
          statSize: size,
          statMtimeMs: 0,
          paramsSha256: paramsSha256({ type: 'tool-calls', sessionId }),
          fp,
        });
        const filePath = skip
          ? toolWrapRecords.uploadFilePath(twWorkDir, sessionId)
          : toolWrapRecords.assembleToolCallsUpload(twWorkDir, sessionId);
        if (!filePath) continue;
        filesToProcess.push({
          namespace: 'tool-calls',
          sessionId,
          filePath,
          size,
          fp,
          manifestKey,
          isCurrentSession: hookSessionId !== null && sessionId === hookSessionId,
        });
      }
      toolWrapRecords.pruneUploadFiles(twWorkDir);
    }
  } catch (err) {
    hookLog(HOOK_FILE, hookSessionId, 'warn',
      `tool-calls: collection skipped (${err && err.message ? err.message : String(err)})`, cwd);
  }

  // -------------------------------------------------------------------------
  // Upload loop
  // -------------------------------------------------------------------------
  let uploadedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  // Manifest write batching. `writeManifest()` serialises and rewrites the WHOLE map, which on
  // this repo is 37,469 entries / 3.0 MB — doing that after every single uploaded file made the
  // per-file cost scale with total history rather than with the file being uploaded.
  //
  // Batched, not deferred to the end: a run that dies mid-way (hook timeout, machine sleep) must
  // still keep credit for what it already shipped, or the next run re-uploads from the top and a
  // large backlog can never converge. The bound is whichever comes first — `MANIFEST_FLUSH_EVERY`
  // new entries or `MANIFEST_FLUSH_INTERVAL_MS` since the last write — so the worst case lost on
  // a hard kill is a bounded number of redundant re-uploads, never a skipped upload (the
  // fingerprint is written only after a successful upload either way).
  let manifestDirtyCount = 0;
  let manifestLastFlushMs = Date.now();
  /** v2 entries the last `pruneManifest()` removed (the return value counts the old manifest's). */
  let prunedV2Entries = 0;

  /**
   * Drop manifest entries whose file is gone, so the store stays bounded.
   *
   * Files really do disappear: `claude-otel` chunks are now deleted the moment they upload, the
   * retention job deletes expired ones, and users delete old `~/.claude/projects/<slug>/*.jsonl`
   * transcripts. Without this the manifest only ever grows, and since every write rewrites the whole
   * map, dead entries cost time on every single run forever.
   *
   * Implemented as a set difference against what this run's scan actually found, gated on
   * `prunableNamespaces` — a namespace whose root failed to resolve is skipped entirely rather than
   * having all its entries dropped. Entries in an unknown namespace (e.g. written by a future hook
   * version, or the legacy `otel/` prefix) are always kept: this must never delete something it does
   * not understand.
   *
   * @param {Set<string>} seenKeys - every manifestKey the scan saw on disk
   * @returns {number} entries removed
   */
  function pruneManifest(seenKeys) {
    let removed = 0;
    /** @param {Map<string, unknown>} map @returns {number} */
    const pruneMap = (map) => {
      let n = 0;
      for (const key of Array.from(map.keys())) {
        if (seenKeys.has(key)) continue;
        const slashIdx = key.indexOf('/');
        if (slashIdx <= 0) continue; // malformed key — leave it alone
        const namespace = key.slice(0, slashIdx);
        if (!prunableNamespaces.has(namespace)) continue;
        map.delete(key);
        n++;
      }
      return n;
    };
    removed += pruneMap(manifest);
    // The v2 manifest is pruned by the very same rule (DD-26), so the two never drift apart.
    prunedV2Entries = pruneMap(manifestV2);
    return removed;
  }

  /** @param {boolean} force - true at the end of the run, to write whatever is still pending */
  function flushManifest(force) {
    if (!force) {
      manifestDirtyCount++;
      const dueByCount = manifestDirtyCount >= MANIFEST_FLUSH_EVERY;
      const dueByTime = Date.now() - manifestLastFlushMs >= MANIFEST_FLUSH_INTERVAL_MS;
      if (!dueByCount && !dueByTime) return;
    } else if (manifestDirtyCount === 0) {
      return;
    }
    writeManifest(telemetryDir, manifestPath, manifest, hookSessionId, cwd, manifestV2);
    manifestDirtyCount = 0;
    manifestLastFlushMs = Date.now();
  }

  /**
   * The harness-snapshot prepends (`harness-snapshot-ref`, plus `harness-snapshot` when the id is
   * unknown) — built at most ONCE PER RUN and attached to at most ONE upload per SESSION: the
   * current session's own artisyn body (DD-7 of the `2026-10-16-sysctx-skill-source` plan).
   *
   * Two separate limits, for two separate costs:
   *
   * 1. Once per run, lazily. The MCP probe (`probeMcpServerTools`) spawns every stdio MCP server
   *    and waits for a JSON-RPC `initialize` + `tools/list` handshake, sequentially, bounded by
   *    `mcpProbeTimeoutMs` each — measured at 4,690 ms for 4 servers under the old once-per-run
   *    scheme this replaces. `getHarnessPrefix()` memoises its result so the probe never runs
   *    twice in one run, and DD-7 step 2 skips it entirely when the snapshot id is already known
   *    (`harness-state.json`'s `knownSnapshotIds`).
   * 2. Once per session, and only on the CURRENT session's `artisyn` body. `harness-snapshot`
   *    describes the harness, not the session, and the server stores it once per (user, id) and
   *    upserts `harness_elements` per REPOSITORY — prepending the full body to every file would
   *    repeat the same bytes across a whole backlog for one identical upsert.
   *
   * `snapshotQuery` is threaded into `uploadFile`/`uploadFileChunked` (DD-7 step 6) so the server
   * can answer `unknownSnapshotId` (DD-8); `commitHarnessReport()` is what
   * `rememberSnapshot`/`forgetSnapshot`/`recordSessionSnapshot` key off, after the upload that
   * carried `harnessPrefix` actually succeeded.
   */
  const workDir = getWorkDirPath(cwd);

  /** The snapshot id `getHarnessPrefix()` computed this run, or null until it has run. */
  let resolvedSnapshotId = null;
  /** True once `getHarnessPrefix()` decided the id was unknown and shipped the full body. */
  let sentFullSnapshot = false;
  /**
   * Query params for the current-session artisyn upload: the harness pair (set by
   * `getHarnessPrefix()`) plus the OKF pair (set by `getOkfPrefix()`).
   * @type {{ snapshotId?: string, snapshotFull?: boolean, okfSnapshotId?: string, okfSnapshotFull?: boolean }|null}
   */
  let snapshotQuery = null;
  /** @type {Buffer|null} */
  let harnessPrefix = null;

  /** The OKF snapshot id `getOkfPrefix()` computed this run, or null (not run, or no snapshot). */
  let resolvedOkfSnapshotId = null;
  /** True once `getOkfPrefix()` decided the OKF id was unknown and shipped the full body. */
  let sentFullOkfSnapshot = false;
  /** @type {Buffer|null} */
  let okfPrefix = null;
  /** The `okf-snapshot-ref` line and the full `okf-snapshot` line `getOkfPrefix()` built. */
  /** @type {Buffer|null} */
  let okfRefLine = null;
  /** @type {Buffer|null} */
  let okfFullLine = null;

  /**
   * Switch the memoised OKF prefix between "ref only" and "ref + full body", keeping the upload
   * query in step. Lets a later upload of the same run drop the body once one upload delivered it,
   * or carry it again after the server said it does not know the id.
   * @param {boolean} full
   */
  function setOkfFull(full) {
    sentFullOkfSnapshot = full;
    snapshotQuery = { ...(snapshotQuery || {}), okfSnapshotId: resolvedOkfSnapshotId, okfSnapshotFull: full };
    okfPrefix = full ? Buffer.concat([okfRefLine, okfFullLine]) : okfRefLine;
  }

  /**
   * External OKF knowledge bases (hook 5.0.0, plan `2026-12-11-okf-external-kb-bundles`):
   * `scan()` runs once before the uploads over the run's transcripts, `linesFor()` gives the
   * `okf-external-snapshot` lines a root session's artisyn body carries, `commit()` records them
   * after that upload succeeded. Off with `okf.external: false`; fail-open like the OKF prefix.
   */
  const okfExternal = createOkfExternalRun({
    cwd,
    config,
    workDir,
    hookSessionId,
    log: (line) => hookLog(HOOK_FILE, hookSessionId, 'result', line, cwd),
  });

  // The code-inventory prepend — its own throttle, its own state file, its own commit point.
  /** @type {Buffer|null} */
  let codeInventoryPrefix = null;
  /** Repo root the pending snapshot was measured for; the state file's key. @type {string|null} */
  let codeInventoryRoot = null;
  let codeInventoryPending = false;

  /**
   * Build the harness-snapshot prefix for the current session's artisyn body (DD-7 steps 1–4),
   * or an empty buffer when there is no current session to pin it to. Memoised, so the static
   * build and the MCP probe each run at most once per run.
   * @returns {Promise<Buffer>}
   */
  async function getHarnessPrefix() {
    if (harnessPrefix) return harnessPrefix;
    if (hookSessionId === null) {
      harnessPrefix = Buffer.alloc(0);
      return harnessPrefix;
    }

    // Resolve the true repo root: cwd is often a monorepo subdirectory (e.g. `client/`), whose
    // own .claude/skills, .claude/agents and .mcp.json don't exist, so scanning raw cwd silently
    // misses every project-level skill/agent/MCP definition that actually lives at the repo root.
    const projectRoot = getGitRoot(cwd || process.cwd());
    const snapshot = buildHarnessSnapshot({
      projectRoot,
      cwd,
      env: process.env,
      log: (line) => hookLog(HOOK_FILE, hookSessionId, 'result', line, cwd),
    });
    resolvedSnapshotId = snapshot.snapshotId;

    const parts = [
      Buffer.from(JSON.stringify({ type: 'harness-snapshot-ref', snapshotId: snapshot.snapshotId }) + '\n', 'utf8'),
    ];

    if (readKnownSnapshots(workDir).includes(snapshot.snapshotId)) {
      // DD-7 step 2: already known — ship only the cheap ref, never probe.
      snapshotQuery = { ...(snapshotQuery || {}), snapshotId: snapshot.snapshotId, snapshotFull: false };
      harnessPrefix = Buffer.concat(parts);
      return harnessPrefix;
    }

    // DD-7 step 3: unknown — probe every stdio-transport MCP server, sequentially (bounded total
    // latency by `mcpProbeTimeoutMs × serverCount`), before shipping the full body.
    // FR-21 (hook 3.5.0): a project `.mcp.json` server is probed only when Claude Code itself would
    // start it — approved in a settings scope Claude Code honours and disabled in none. An
    // unapproved one is reported unprobed (`connected`/`tools` absent), never started.
    const approvals = readMcpApprovals(projectRoot, process.env);
    const mcpServers = [];
    for (const entry of snapshot.mcpServers) {
      const rawCfg = snapshot.rawConfigByName.get(entry.name);
      const hasCommand = !!(rawCfg && typeof rawCfg.command === 'string' && rawCfg.command.trim());
      if (!hasCommand) {
        mcpServers.push(entry); // url/SSE-based server — out of scope for the probe, left undefined
        continue;
      }
      if (entry.configSource === 'project' && !isProjectMcpServerApproved(entry.name, approvals)) {
        mcpServers.push(entry);
        continue;
      }
      const { connected, tools } = await probeMcpServerTools(
        entry.name, rawCfg, config.mcpProbeTimeoutMs, { sessionId: hookSessionId },
      );
      mcpServers.push({ ...entry, connected, tools });
    }

    // FR-23 (hook 3.5.0): personal skills, commands, workflows, untracked rules and user-scope MCP
    // servers are uploaded as metadata only.
    const uploaded = toMetadataOnlyUpload({
      skills: snapshot.skills,
      agents: snapshot.agents || [],
      mcpServers,
      systemContext: snapshot.systemContext,
      denyReadRules: snapshot.denyReadRules,
    });
    parts.push(Buffer.from(JSON.stringify({
      type: 'harness-snapshot',
      snapshotId: snapshot.snapshotId,
      schemaVersion: HARNESS_SNAPSHOT_SCHEMA_VERSION,
      // perToolDetailSupported: true is the capability flag — its presence, not the hookVersion
      // string, is what lets the server tell "old hook, per-tool detail never attempted" apart
      // from "capable hook, this server had zero tools / failed to connect".
      perToolDetailSupported: true,
      skills: uploaded.skills,
      agents: uploaded.agents,
      mcpServers: uploaded.mcpServers,
      systemContext: uploaded.systemContext,
      // hook 3.6.0: the `Read(...)` deny rules (project entries only, FR-23). Absent when there
      // are none, so an older server and an older body look the same.
      ...(uploaded.denyReadRules.length > 0 ? { denyReadRules: uploaded.denyReadRules } : {}),
    }) + '\n', 'utf8'));

    sentFullSnapshot = true;
    snapshotQuery = { ...(snapshotQuery || {}), snapshotId: snapshot.snapshotId, snapshotFull: true };
    harnessPrefix = Buffer.concat(parts);
    return harnessPrefix;
  }

  /**
   * Record the outcome of the current-session artisyn upload that just carried `getHarnessPrefix()`
   * (DD-7/DD-19), after that upload succeeded — same commit-after-success rule the manifest uses,
   * so a failed upload is retried by the next run instead of being silently marked as delivered.
   * @param {string|undefined} unknownSnapshotId - from the server's response (DD-8).
   */
  function commitHarnessReport(unknownSnapshotId) {
    if (resolvedSnapshotId === null) return;
    const id12 = resolvedSnapshotId.slice(0, 12);

    if (unknownSnapshotId === resolvedSnapshotId) {
      // DD-21's self-heal: a purge raced the controller's "known" answer. Forget it so the next
      // upload of this session resends the full body.
      forgetSnapshot(workDir, resolvedSnapshotId);
      hookLog(HOOK_FILE, hookSessionId, 'result', `harness: snapshot ${id12} unknown on server — will resend`, cwd);
    } else if (sentFullSnapshot) {
      rememberSnapshot(workDir, resolvedSnapshotId);
      hookLog(HOOK_FILE, hookSessionId, 'result', `harness: snapshot ${id12} sent`, cwd);
    } else {
      hookLog(HOOK_FILE, hookSessionId, 'result', `harness: snapshot ${id12} known`, cwd);
    }

    // DD-19: always recorded, regardless of the outcome above, so prompt-upload-hook.js's fast
    // path can prepend this session's ref without recomputing anything.
    if (hookSessionId !== null) {
      recordSessionSnapshot(workDir, hookSessionId, resolvedSnapshotId);
    }
  }

  /**
   * The OKF snapshot prepend for the current session's artisyn body (plan
   * `2026-10-27-okf-usage-tab`, DD-20): always the `okf-snapshot-ref` line, plus the full
   * `okf-snapshot` line when `okf-state.json` does not list the id yet. Detection runs only here,
   * at upload, never at SessionStart. Memoised per run.
   *
   * Fail-open: any failure (detection, git, state) is logged and yields an empty buffer, so the
   * upload goes out without OKF lines — OKF can never fail an upload.
   * @returns {Buffer}
   */
  function getOkfPrefix() {
    if (okfPrefix) return okfPrefix;
    okfPrefix = Buffer.alloc(0);
    if (hookSessionId === null) return okfPrefix;
    const log = (line) => hookLog(HOOK_FILE, hookSessionId, 'result', line, cwd);
    try {
      const projectRoot = getGitRoot(cwd || process.cwd());
      const snapshot = buildOkfSnapshot({ projectRoot, config, log, workDir });
      if (!snapshot) return okfPrefix;

      const id = snapshot.okfSnapshotId;
      okfRefLine = Buffer.from(JSON.stringify(buildOkfSnapshotRef(id)) + '\n', 'utf8');
      okfFullLine = Buffer.from(JSON.stringify(snapshot) + '\n', 'utf8');
      resolvedOkfSnapshotId = id;
      setOkfFull(!readKnownOkfSnapshots(workDir).includes(id));
    } catch (err) {
      hookLog(HOOK_FILE, hookSessionId, 'warn',
        `okf: snapshot skipped (${err && err.message ? err.message : String(err)})`, cwd);
      resolvedOkfSnapshotId = null;
      sentFullOkfSnapshot = false;
      okfPrefix = Buffer.alloc(0);
    }
    return okfPrefix;
  }

  /**
   * Record the OKF outcome after the upload that carried `getOkfPrefix()` succeeded (DD-20):
   * forget the id when the server echoed it as `unknownOkfSnapshotId` (next upload resends the full
   * body), remember it when the full body was sent. Never throws.
   * @param {string|undefined} unknownOkfSnapshotId
   */
  function commitOkfReport(unknownOkfSnapshotId) {
    if (resolvedOkfSnapshotId === null) return;
    try {
      const id12 = resolvedOkfSnapshotId.slice(0, 12);
      if (unknownOkfSnapshotId === resolvedOkfSnapshotId) {
        forgetOkfSnapshot(workDir, resolvedOkfSnapshotId);
        setOkfFull(true);
        hookLog(HOOK_FILE, hookSessionId, 'result', `okf: snapshot ${id12} unknown on server — will resend`, cwd);
      } else if (sentFullOkfSnapshot) {
        rememberOkfSnapshot(workDir, resolvedOkfSnapshotId);
        setOkfFull(false);
        hookLog(HOOK_FILE, hookSessionId, 'result', `okf: snapshot ${id12} sent`, cwd);
      } else {
        hookLog(HOOK_FILE, hookSessionId, 'result', `okf: snapshot ${id12} known`, cwd);
      }
    } catch (err) {
      hookLog(HOOK_FILE, hookSessionId, 'warn',
        `okf: state not updated (${err && err.message ? err.message : String(err)})`, cwd);
    }
  }

  /**
   * The `code-inventory` prepend — how big the repo's tracked codebase is, measured
   * at most once per `CODE_INVENTORY_THROTTLE_MS` per repo root.
   *
   * It is deliberately NOT hung off `getHarnessPrefix()`'s snapshot id. That id covers CLAUDE.md /
   * skills / agents / MCP config, which on a working repo almost never change, so an inventory
   * gated on it would be measured once and then go stale for weeks while the codebase it
   * describes grew — and it is a *denominator*, so a stale one silently skews every percentage
   * computed from it. A plain time window is the right gate for a measurement of something that
   * changes with every commit.
   *
   * Unlike the harness prefix there is no once-per-session rule: the throttle is the only limit,
   * and a session spanning several windows legitimately reports a fresh snapshot in each. The
   * server keeps the history and each report divides by the newest snapshot at or before its own
   * period end.
   *
   * @returns {Buffer} the NDJSON line, or an empty buffer when nothing is due
   */
  function getCodeInventoryPrefix() {
    if (codeInventoryPrefix) return codeInventoryPrefix;
    codeInventoryPrefix = Buffer.alloc(0);

    const projectRoot = getGitRoot(cwd || process.cwd());
    const state = readCodeInventoryState(workDir);
    const lastReportedAt = state[projectRoot];
    if (typeof lastReportedAt === 'number'
      && Date.now() - lastReportedAt < CODE_INVENTORY_THROTTLE_MS) {
      return codeInventoryPrefix;
    }

    const inventory = buildCodeInventory(projectRoot);
    if (inventory === null) {
      // Not a repo, no git, or (the usual case) a repo with no commits yet. Nothing is committed
      // to the state file either, so a repo that gets its first commit is measured on the next
      // run instead of waiting out a window it never reported in.
      hookLog(HOOK_FILE, hookSessionId, 'result',
        `code-inventory: not measurable at ${projectRoot} — no snapshot sent`, cwd);
      return codeInventoryPrefix;
    }

    codeInventoryRoot = projectRoot;
    codeInventoryPending = true;
    codeInventoryPrefix = Buffer.from(
      JSON.stringify({ type: 'code-inventory', projectRoot, ...inventory }) + '\n',
      'utf8',
    );
    return codeInventoryPrefix;
  }

  /**
   * Record the inventory snapshot after the upload that carried it succeeded — the same
   * commit-after-success rule `commitHarnessReport()` uses, so a failed upload is retried by the
   * next run rather than being throttled away for six hours having never arrived.
   */
  function commitCodeInventoryReport() {
    if (!codeInventoryPending || codeInventoryRoot === null) return;
    const state = readCodeInventoryState(workDir);
    state[codeInventoryRoot] = Date.now();
    const persisted = writeCodeInventoryState(workDir, state);
    codeInventoryPending = false;
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `code-inventory: reported for ${codeInventoryRoot} (${codeInventoryPrefix ? codeInventoryPrefix.length : 0} bytes), `
      + `state ${persisted ? 'saved' : 'NOT saved — will re-measure on the next run'}`,
      cwd);
  }

  /**
   * Upload a single collected file: applies skip logic, artisyn-only project-context
   * prepends (+ any extraEvents), size-warns, uploads, and records manifest/hook.log
   * outcome. Shared by the main pass and the deferred current-session-artisyn pass
   * (the latter carries the hook-status event as an extra prepend).
   * @param {object} entry - one of filesToProcess
   * @param {object[]} extraEvents - extra JSON objects to prepend to an artisyn body
   * @returns {Promise<{ success: boolean, reason: string|null, warnings?: string[], unknownSnapshotId?: string,
   *   unknownOkfSnapshotId?: string }>}
   *   `unknownSnapshotId` / `unknownOkfSnapshotId` are only ever set on the current-session artisyn upload — every other
   *   call passes no `snapshotQuery`, so the server never returns the field for them.
   */
  async function processFile(entry, extraEvents) {
    const { namespace, sessionId, filePath, size, fp, isCurrentSession, manifestKey: mkOverride, parentSessionId, workflowRunId, agentDescription, workflowPhase } = entry;
    const agentMeta = agentDescription || workflowPhase ? { agentDescription, workflowPhase } : null;
    const manifestKey = mkOverride ?? `${namespace}/${path.basename(filePath)}`;
    /** True when this upload is a backlog session's artisyn body carrying the OKF lines. */
    let carriedBacklogOkf = false;
    /** True when this artisyn body carries `okf-external-snapshot` lines (committed on success). */
    let carriedExternalOkf = false;
    const isCurrentArtisyn = isCurrentSession && namespace === 'artisyn';
    const isToolCalls = namespace === 'tool-calls';
    const isOtel = namespace === 'claude-otel';
    const fileParamsSha256 = paramsSha256({
      type: namespace, sessionId, parentSessionId, workflowRunId, agentDescription, workflowPhase,
    });

    // The stat the skip test and the v2 entry use, taken BEFORE the read (DD-26): a write that
    // lands between this stat and the read leaves a newer mtime on disk than the one recorded, so
    // the next run re-sends instead of skipping it. `tool-calls` has no single source file: its
    // "size" is Σ(size+1) of the source files and its mtime is not compared (0), `fp` covers it.
    // `claude-otel` chunks are immutable and never get a v2 entry, so the scan size is enough.
    let statSize = size;
    let statMtimeMs = 0;
    if (!isToolCalls && !isOtel && !isCurrentArtisyn) {
      try {
        const st = fs.statSync(filePath);
        statSize = st.size;
        statMtimeMs = st.mtimeMs;
      } catch {
        // Gone or unreadable: an impossible mtime never matches a v2 entry, so the file is "sent"
        // and the read below reports the real error.
        statMtimeMs = -1;
      }
    }

    // Skip logic (`decideUploadSkip`, DD-26). Applies to the current session's own files too —
    // only the current-session artisyn entry is exempt (see the matching guard on the manifest
    // write below). `claude-otel` keeps the size-only rule: it never gets a v2 entry.
    const decision = decideUploadSkip({
      isCurrentArtisyn,
      oldSize: manifest.get(manifestKey),
      v2: isOtel ? undefined : manifestV2.get(manifestKey),
      statSize,
      statMtimeMs,
      paramsSha256: fileParamsSha256,
      fp: isToolCalls ? fp : undefined,
    });
    if (decision.skip) {
      if (decision.adopt && !isOtel) {
        // First run of a v2-aware hook: the old manifest alone proved this upload; record the v2
        // entry from the current stat so the next run can compare mtime / params / fp.
        const adopted = { size: statSize, mtimeMs: statMtimeMs, paramsSha256: fileParamsSha256 };
        if (isToolCalls && typeof fp === 'string') adopted.fp = fp;
        manifestV2.set(manifestKey, adopted);
        flushManifest(false);
      }
      // A `claude-otel` chunk recorded at its current size has provably been uploaded already —
      // that entry is only ever written after a successful upload. Since a chunk is immutable
      // once written, the local copy is now pure dead weight, so delete it here too, not just on
      // the upload path. Without this branch the chunks that were already uploaded by an earlier
      // hook version would never be reclaimed: they are skipped before reaching the upload code,
      // so they would sit on disk and in the manifest until retention expired them (7 days by
      // default). On this repo that was 31,748 chunks / 473 MB and 31,745 manifest entries.
      if (namespace === 'claude-otel') {
        try {
          fs.unlinkSync(filePath);
          if (manifest.delete(manifestKey)) flushManifest(false);
        } catch {
          // Locked or unreadable — leave both the file and its entry alone; the retention prune
          // is the fallback, exactly as before.
        }
      }
      skippedCount++;
      return { success: true, reason: null };
    }

    // Read file content
    let body;
    try {
      body = fs.readFileSync(filePath);
    } catch (err) {
      process.stderr.write(`send-logs-hook: cannot read ${filePath}: ${err.message}\n`);
      hookLog(HOOK_FILE, hookSessionId, 'fail', `${manifestKey}: cannot read file: ${err.message}`, cwd);
      failedCount++;
      return { success: false, reason: `cannot read file: ${err.message}`, retryable: true };
    }
    /** The byte length actually read — what both manifests record (DD-26), not the scan size. */
    const readSize = body.length;
    /** The raw file bytes, before sanitizing — what the append state describes. */
    const rawBuf = body;

    // Append path (traffic optimization, Design Decisions 18–21): a `claude` / `claude-subagent`
    // transcript only grows, so when the v2 entry knows how much the server already holds, only
    // the new complete lines are sent. Any doubt returns `full-needed` and the full upload below
    // runs exactly as before.
    const isClaudeLog = namespace === 'claude' || namespace === 'claude-subagent';
    /** Why the full upload runs instead of an append (null: not a claude log). */
    let appendFallbackReason = null;
    if (isClaudeLog) {
      const appended = await uploadWithAppend({
        buf: rawBuf,
        state: appendStateForEntry(manifestV2.get(manifestKey), fileParamsSha256),
        manifestKey, serverUrl, apiKey, namespace, sessionId,
        parentSessionId: parentSessionId || null,
        workflowRunId: workflowRunId || null,
        agentMeta, timeoutMs, hookSessionId, cwd, telemetryDir,
      });
      const recordAppendState = (newState) => {
        manifest.set(manifestKey, readSize);
        manifestV2.set(manifestKey, {
          size: readSize,
          mtimeMs: statMtimeMs,
          paramsSha256: fileParamsSha256,
          appendBytes: newState.bytes,
          appendLines: newState.lines,
          appendSha256: newState.sha256,
        });
        flushManifest(false);
      };
      if (appended.kind === 'none') {
        // No new complete line since the last upload: nothing to send.
        recordAppendState(appended.newState);
        skippedCount++;
        return { success: true, reason: null };
      }
      if (appended.kind === 'appended') {
        const appendResult = appended.result;
        // DD-25 feedback for OTHER keys, as on the full path; this file's own key is Design
        // Decision 19's business and is checked right after.
        if (Array.isArray(appendResult.failedUploads) && appendResult.failedUploads.length > 0) {
          const forgotten = forgetFailedUploadsInMaps(manifest, manifestV2, appendResult.failedUploads, manifestKey);
          if (forgotten.length > 0) {
            manifestDirtyCount += forgotten.length;
            flushManifest(false);
            hookLog(HOOK_FILE, hookSessionId, 'result', formatFailedUploadsLine(forgotten), cwd);
          }
        }
        if (appendResult.sessionDeleted === true) {
          hookLog(HOOK_FILE, hookSessionId, 'result', formatSessionDeletedLine(manifestKey), cwd);
        }
        hookLog(HOOK_FILE, hookSessionId, 'result', formatAppendResultLine(manifestKey, appended), cwd);
        if (failedUploadsIncludeKey(appendResult.failedUploads, manifestKey)) {
          // Design Decision 19: the server could not process an earlier upload of this file, so
          // its copy is not what the append state says — re-send the whole file now.
          appendFallbackReason = 'failed-feedback';
        } else {
          recordAppendState(appended.newState);
          uploadedCount++;
          return {
            success: true,
            reason: null,
            warnings: appendResult.warnings,
            statusCode: appendResult.statusCode,
            unreachable: false,
            errorCode: appendResult.errorCode,
          };
        }
      } else {
        appendFallbackReason = appended.reason;
      }
      const fallbackLine = formatAppendFallbackLine(manifestKey, appendFallbackReason);
      if (fallbackLine) hookLog(HOOK_FILE, hookSessionId, 'result', fallbackLine, cwd);
    }

    // No trailing-partial-line trim for otel any more: the receiver writes each chunk to a .tmp
    // and renames it into place, so a `.jsonl` chunk is always complete by construction. The old
    // trim existed because the receiver appended to a live file; keeping it now would be worse
    // than useless, since it would silently truncate a genuinely malformed chunk into a
    // "valid" one and hide the corruption instead of failing loudly.
    //
    // `sanitizeNdjson()` below is the opposite of that trim, not a reintroduction of it: it drops
    // only the individual lines that do not parse, and reports every one of them to `hook.log`
    // with its line number, byte length and parse error — the corruption still surfaces, it just
    // no longer takes the whole session down with it. Applied to the file's own bytes before the
    // artisyn prepends, which are `JSON.stringify()` output and valid by construction.
    const sanitized = sanitizeNdjson(body);
    for (const msg of formatDroppedLines(manifestKey, sanitized)) {
      hookLog(HOOK_FILE, hookSessionId, 'warn', msg, cwd);
    }
    body = sanitized.body;
    if (sanitized.dropped.length > 0 && body.length === 0) {
      // Nothing survived. Report it as a failure rather than uploading only the context prepends:
      // the server would 201 that, and the session would silently look ingested but empty.
      // Gated on having actually dropped something, so a file that was already empty keeps
      // whatever behaviour it had before this check existed.
      const reason = 'no valid JSON lines left after sanitizing';
      hookLog(HOOK_FILE, hookSessionId, 'fail', `${manifestKey}: ${reason}`, cwd);
      failedCount++;
      return { success: false, reason };
    }

    // Binary payloads (base64 images / PDFs) in a transcript are replaced with stubs before upload
    // (algorithm doc transcript-binary-stub.md, the one exception to "upload as is"). No record is
    // dropped, so the manifests below still record the raw read (`readSize`, `rawBuf`): a session
    // whose upload was only stripped is skipped on the next `Stop` like any other.
    body = stripUploadBody(namespace, body).body;

    // For artisyn sessions only, prepend project-context events (harness-snapshot-ref, plus the
    // full harness-snapshot when unknown, plus any extraEvents such as the current-session
    // hook-status event). The artisyn log is the metadata carrier; the server merges it with the
    // claude log when serving session data to the viewer.
    if (namespace === 'artisyn') {
      const parts = [];
      // extraEvents land ahead of the harness prefix, LAST event first: the old per-file code
      // prepended them one at a time onto an already-prefixed body, so iterating in reverse here
      // reproduces that order byte for byte.
      for (let i = extraEvents.length - 1; i >= 0; i--) {
        parts.push(Buffer.from(JSON.stringify(extraEvents[i]) + '\n', 'utf8'));
      }
      // The harness-snapshot prepend rides ONLY on the current session's own artisyn body: it
      // describes the repo's harness at upload time, not that session's, and the server upserts
      // `harness_elements` per repo — attaching it to every backlog file would repeat the same
      // bytes across a whole backlog for one identical upsert.
      if (isCurrentSession) {
        parts.push(await getHarnessPrefix());
        // Same carrier, different gate: the harness prefix is snapshot-id- and session-scoped,
        // the inventory is a six-hourly measurement of the repo.
        // Pushed after it so the pre-existing events keep their exact byte order.
        parts.push(getCodeInventoryPrefix());
        // OKF snapshot lines (DD-20): same gate as the harness prefix; pushed last so every
        // pre-existing event keeps its byte order. Empty when OKF detection failed.
        parts.push(getOkfPrefix());
        // External OKF lines (hook 5.0.0): after every pre-existing prepend, so their byte order
        // stays as before; empty when nothing changed since the last delivered upload.
        const external = okfExternal.linesFor(sessionId);
        if (external.length > 0) {
          parts.push(external);
          carriedExternalOkf = true;
        }
      } else {
        // A backlog session (e.g. one whose own upload failed and a later session's full scan
        // re-uploads it) gets the OKF lines too: unlike the harness, the OKF snapshot is pinned per
        // session, and without it that session never gets one. The server sets it only while the
        // session's `okf_snapshot_id` is NULL, so a session that already has one keeps it.
        const okf = getOkfPrefix();
        if (okf.length > 0) {
          parts.push(okf);
          carriedBacklogOkf = true;
        }
        // The backlog session's own external OKF lines, as for the current session.
        const external = okfExternal.linesFor(sessionId);
        if (external.length > 0) {
          parts.push(external);
          carriedExternalOkf = true;
        }
      }
      parts.push(body);
      body = Buffer.concat(parts);
    }

    const bodyBytes = Buffer.byteLength(body);
    const MB40 = 40 * 1024 * 1024;
    if (bodyBytes > MB40) {
      const mb = (bodyBytes / 1024 / 1024).toFixed(1);
      process.stderr.write(`send-logs-hook: payload size=${mb} MB exceeds 40 MB warning threshold for ${namespace}/${sessionId}\n`);
      hookLog(HOOK_FILE, hookSessionId, 'warn', `payload size=${mb} MB exceeds 40 MB warning threshold`, cwd);
    }

    // Upload query: the current session's artisyn body carries the harness + OKF pair; a backlog
    // artisyn body only the OKF pair it actually carries; every other file none.
    const fileQuery = isCurrentSession && namespace === 'artisyn'
      ? snapshotQuery
      : carriedBacklogOkf
        ? { okfSnapshotId: snapshotQuery.okfSnapshotId, okfSnapshotFull: snapshotQuery.okfSnapshotFull }
        : null;

    // The routing test stays the *uncompressed* size: `uploadFileMaybeCompressed()` decides for
    // itself whether the single request it sends is gzipped.
    const result = bodyBytes > CHUNK_SIZE_BYTES
      ? await uploadFileChunked(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId || null, workflowRunId || null, telemetryDir, manifestKey, fileQuery, agentMeta)
      : await uploadFileMaybeCompressed(serverUrl, apiKey, namespace, sessionId, body, timeoutMs, hookSessionId, cwd, parentSessionId || null, workflowRunId || null, fileQuery, agentMeta, telemetryDir);
    const { success, reason, warnings, unknownSnapshotId, unknownOkfSnapshotId } = result;
    // Committed right away, so the next backlog file carries only the ref once the body landed.
    if (success && carriedBacklogOkf) commitOkfReport(unknownOkfSnapshotId);
    if (success && carriedExternalOkf) okfExternal.commit(sessionId);

    // DD-25 upload feedback. `failedUploads`: the server could not process those uploads and has
    // flagged the failures delivered — forget their keys in both in-memory manifests so this scan
    // (if the file is still ahead in the queue) or the next one re-sends them. This upload's own
    // key is kept: it just went through with the current bytes. `sessionDeleted`: the session is
    // deleted on the server; the 201 counts as done and is never retried.
    if (Array.isArray(result.failedUploads) && result.failedUploads.length > 0) {
      const forgotten = forgetFailedUploadsInMaps(manifest, manifestV2, result.failedUploads, manifestKey);
      if (forgotten.length > 0) {
        manifestDirtyCount += forgotten.length;
        flushManifest(false);
        hookLog(HOOK_FILE, hookSessionId, 'result', formatFailedUploadsLine(forgotten), cwd);
      }
    }
    if (result.sessionDeleted === true) {
      hookLog(HOOK_FILE, hookSessionId, 'result', formatSessionDeletedLine(manifestKey), cwd);
    }

    if (success) {
      // `claude-otel` chunks are DELETED once uploaded, not fingerprinted. Unlike a session
      // transcript, a chunk is immutable after it is written: the receiver writes one file per
      // inbound OTLP request via temp+rename, and never reopens it. So a successfully uploaded
      // chunk is dead weight locally — it can only ever be re-uploaded identically. Deleting it
      // keeps the whole otel tree out of every later run's directory walk AND out of the manifest,
      // which is where both costs lived: 33,613 chunks / 450 MB on disk and 31,547 of the
      // manifest's 37,469 entries. `pruneOtelDir()` stays as the safety net for chunks whose
      // upload never succeeded.
      if (namespace === 'claude-otel') {
        let removed = false;
        try {
          fs.unlinkSync(filePath);
          removed = true;
        } catch (err) {
          // Could not delete (locked, permissions): fall back to fingerprinting it so the next run
          // skips it instead of re-uploading, and let the retention prune deal with the file.
          hookLog(HOOK_FILE, hookSessionId, 'warn',
            `otel chunk uploaded but not deleted (${manifestKey}): ${err.message}`, cwd);
        }
        if (removed) {
          // No manifest entry for a file that no longer exists — and drop any entry an earlier
          // hook version recorded, so the manifest shrinks on the first run after upgrading.
          if (manifest.delete(manifestKey)) flushManifest(false);
        } else {
          manifest.set(manifestKey, size);
          flushManifest(false);
        }
      } else if (!(isCurrentSession && namespace === 'artisyn')) {
        // Current-session files ARE recorded in the manifest, by their stat-time on-disk size:
        // Claude Code appends turn_duration to the JSONL after the Stop hook fires, so the size
        // changes and the `recorded === size` check above skips only a transcript that genuinely
        // did not change since the last upload — the late-written events still trigger a re-upload.
        // The current session's own artisyn file is the one exception: its uploaded body carries the
        // context prepends and this run's hook-status event, none of which the on-disk size reflects,
        // so an unchanged size there would wrongly skip a body that is different every run.
        //
        // Both manifests get the entry in the same flush (DD-26): the old one the byte length read
        // (Σ(size+1) for `tool-calls`), v2 that size plus the pre-read mtime, the params hash and
        // for `tool-calls` the fingerprint.
        const recordedSize = isToolCalls ? size : readSize;
        const v2Entry = { size: recordedSize, mtimeMs: isToolCalls ? 0 : statMtimeMs, paramsSha256: fileParamsSha256 };
        if (isToolCalls && typeof fp === 'string') v2Entry.fp = fp;
        // Append state after a full upload of a claude log (Design Decisions 15 and 19): none when
        // the server reported this very file as failed, or when the file ends in a parseable record
        // without a newline (`stateAfterFull` → null). The next upload is then a full one again.
        if (isClaudeLog && !failedUploadsIncludeKey(result.failedUploads, manifestKey)) {
          const fullState = stateAfterFull(rawBuf);
          if (fullState) {
            v2Entry.appendBytes = fullState.bytes;
            v2Entry.appendLines = fullState.lines;
            v2Entry.appendSha256 = fullState.sha256;
          }
        }
        manifest.set(manifestKey, recordedSize);
        manifestV2.set(manifestKey, v2Entry);
        flushManifest(false);
      }
      uploadedCount++;
      hookLog(HOOK_FILE, hookSessionId, 'result', formatUploadResultLine(manifestKey, result), cwd);
    } else {
      hookLog(HOOK_FILE, hookSessionId, 'fail', `${manifestKey}: ${reason}`, cwd);
      failedCount++;
    }

    return {
      success,
      reason,
      warnings,
      unknownSnapshotId,
      unknownOkfSnapshotId,
      statusCode: result.statusCode,
      unreachable: result.unreachable === true,
      errorCode: result.errorCode,
      // FR-3: refused by an intermediary in every encoding (OTEL chunks become blocked records).
      blockedByIntermediary: result.blockedByIntermediary === true,
      snippet: typeof result.snippet === 'string' ? result.snippet : '',
    };
  }

  /**
   * DD-9 run result: per-file failures classified per DD-12, `aborted` per DD-13; `blocked` counts
   * the OTEL chunks blocked by an intermediary this run plus the recorded ones left out (FR-3) —
   * `classifyRunOutcome` ignores it.
   */
  const runResult = { uploaded: 0, retryableFailures: 0, permanentFailures: 0, blocked: blockedSkipped, aborted: false };
  /**
   * @param {{ success: boolean }} fileResult
   * @param {boolean} [isBlocked] - an OTEL chunk recorded as blocked: neither retryable nor permanent
   */
  const countFailure = (fileResult, isBlocked = false) => {
    if (fileResult.success) return;
    if (isBlocked) runResult.blocked++;
    else if (isRetryableUploadFailure(fileResult)) runResult.retryableFailures++;
    else runResult.permanentFailures++;
  };

  // The current session's own artisyn file is processed last, once every other
  // file's outcome is known, so the hook-status event it carries can report
  // this run's nonUploadableLogs. (If this specific upload itself fails, the
  // status report is lost until the next successful Stop — accepted trade-off,
  // consistent with the hook's fail-open design.)
  const currentArtisynEntries = filesToProcess.filter((f) => f.namespace === 'artisyn' && f.isCurrentSession);
  const otherEntries = filesToProcess.filter((f) => !(f.namespace === 'artisyn' && f.isCurrentSession));

  // Upload the current session's own claude/claude-subagent transcripts first so a session
  // being actively worked on shows up promptly. For post-turn analysis this order is a best effort
  // only (DD-17): its worker runs in parallel with this upload (and, once `Stop` hands off to the
  // shared receiver's job queue, ahead of it), falling back to a local aggregate when the session is
  // not ingested yet — nothing relies on the transcript being uploaded first. This happens without
  // disturbing claude-otel's global
  // lexicographic write-order invariant: claude-otel entries are never pulled out of
  // `remainder`, so their relative order to each other never changes.
  const priorityEntries = otherEntries.filter(
    (f) => f.isCurrentSession && (f.namespace === 'claude' || f.namespace === 'claude-subagent'),
  );
  const remainder = otherEntries.filter(
    (f) => !(f.isCurrentSession && (f.namespace === 'claude' || f.namespace === 'claude-subagent')),
  );

  /** @type {{ file: string, reason: string }[]} */
  const nonUploadableLogs = [];
  let hadTimeoutFailure = false;
  /** Paths of `claude-otel` chunks whose upload failed this run — shielded from the prune below. */
  const failedOtelPaths = new Set();

  /** @type {string[]} */
  const allWarnings = [];

  // External OKF detection (FR-1): the new transcript lines of the whole run, before any upload,
  // so every artisyn body below can carry the roots its session reached.
  await okfExternal.scan(filesToProcess, manifestV2);

  const mainPass = [...priorityEntries, ...remainder];
  for (let i = 0; i < mainPass.length; i++) {
    const entry = mainPass[i];
    const fileResult = await processFile(entry, []);
    const { success, reason, warnings } = fileResult;
    const isOtelEntry = entry.namespace === 'claude-otel';
    // FR-3: an OTEL chunk refused by an intermediary in every encoding gets (or updates) its
    // blocked record; a success clears one. Transcripts never get a record.
    const isBlocked = isOtelEntry && blockedRun !== null
      && blockedRun.onResult(chunkKey(entry.sessionId, path.basename(entry.filePath)), fileResult, entry.size);
    countFailure(fileResult, isBlocked);
    if (warnings && warnings.length > 0) {
      allWarnings.push(...warnings);
    }
    if (!success && fileResult.unreachable) {
      // DD-13: no connection — stop here instead of paying a connect timeout per remaining file.
      // The rest stays unmanifested for the next run; unsent otel chunks are shielded from the prune.
      runResult.aborted = true;
      for (const left of mainPass.slice(i)) {
        if (left.namespace === 'claude-otel') failedOtelPaths.add(left.filePath);
      }
      nonUploadableLogs.push({ file: entry.filePath, reason });
      hookLog(HOOK_FILE, hookSessionId, 'result',
        formatAbortedLine(fileResult, mainPass.length - i + currentArtisynEntries.length), cwd);
      break;
    }
    if (!success) {
      if (isOtelEntry) failedOtelPaths.add(entry.filePath);
      // Blocked chunks stay local to the hook: the server is not told (FR-3).
      if (!isBlocked) nonUploadableLogs.push({ file: entry.filePath, reason });
      if (reason && reason.startsWith('timeout after')) {
        hadTimeoutFailure = true;
        upsertRecommendation(cwd, {
          rule: 'timeout-on-upload',
          message: 'Log uploads are timing out — consider raising sendLogsTimeoutMs in .artisyn/config/log-hub.local.json',
          detectedAt: new Date().toISOString(),
        });
      }
    }
  }

  // Every manifest-writing upload has now happened (the deferred current-session artisyn pass
  // below is exempt from the manifest by design). Prune dead entries first so the single final
  // write persists both the new fingerprints and the removals.
  const seenManifestKeys = new Set(
    filesToProcess.map((f) => f.manifestKey ?? `${f.namespace}/${path.basename(f.filePath)}`),
  );
  for (const key of blockedSkippedKeys) seenManifestKeys.add(key);

  // FR-3: close the blocked-chunk state before the hook-status event is built, so the event carries
  // this run's `otel-chunks-blocked` recommendation; its kept paths shield the chunks from the prune.
  const blockedSummary = blockedRun ? finishBlockedOtelRun(blockedRun, serverUrl, hookSessionId, cwd) : null;
  const prunedEntries = pruneManifest(seenManifestKeys);
  if (prunedEntries > 0 || prunedV2Entries > 0) {
    // Force the write even if no upload happened this run: a pure-pruning run still shrank the map.
    manifestDirtyCount += prunedEntries + prunedV2Entries;
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `manifest prune: removed=${prunedEntries} remaining=${manifest.size}`
      + ` v2removed=${prunedV2Entries} v2remaining=${manifestV2.size}`
      + ` namespaces=${Array.from(prunableNamespaces).sort().join(',') || 'none'}`,
      cwd);
  }
  flushManifest(true);

  // A run with no timeout failures means uploads are healthy again — clear a
  // previously recorded warning so it doesn't outlive the condition that caused it.
  if (!hadTimeoutFailure) {
    removeRecommendation(cwd, 'timeout-on-upload');
  }

  const hookStatusEvent = {
    type: 'hook-status',
    hookVersion: getHookVersion(),
    // DD-16 (additive; older servers drop it): the Node.js the hooks run on.
    nodeVersion: effectiveNodeVersion(),
    timestamp: new Date().toISOString(),
    logTail: readLogTail(cwd, 50),
    nonUploadableLogs,
    recommendations: readRecommendations(cwd).recommendations,
    // DD-16 (additive; older servers drop it). `failedJobs` is counted before the DD-9 cleanup a
    // `done` outcome of this run triggers.
    uploadQueue: { mode, stuckTakenOver, failedJobs: countFailedJobs(telemetryDir) },
  };

  // After a DD-13 abort the server is unreachable: the deferred pass would only fail too.
  for (const entry of runResult.aborted ? [] : currentArtisynEntries) {
    const fileResult = await processFile(entry, [hookStatusEvent]);
    const { success, warnings, unknownSnapshotId, unknownOkfSnapshotId } = fileResult;
    countFailure(fileResult);
    if (!success && fileResult.unreachable) runResult.aborted = true;
    if (warnings && warnings.length > 0) {
      allWarnings.push(...warnings);
    }
    // This is the only upload that can carry the harness-snapshot prefix, so this is where the
    // report is committed — after it succeeded. A failure leaves the state untouched and the
    // next run retries, rather than recording a report the server never received.
    if (success) {
      commitHarnessReport(unknownSnapshotId);
      commitCodeInventoryReport();
      commitOkfReport(unknownOkfSnapshotId);
    }
  }
  // The deferred pass runs after the final flush above. It never records its own entry, but its
  // response can carry DD-25 `failedUploads`, which `processFile` forgets in the in-memory
  // manifests — persist that, or the next Stop would still skip the failed files. No-op when clean.
  flushManifest(true);

  // Surface any server-reported broken-upload warnings the same way `timeout-on-upload`
  // does: a recommendation while the condition persists, cleared once it no longer does.
  // Deduped: the server repeats an unresolved failed-upload warning on every upload call
  // made during this run, so `allWarnings` can carry the same string many times over.
  const uniqueWarnings = Array.from(new Set(allWarnings));
  if (uniqueWarnings.length > 0) {
    upsertRecommendation(cwd, {
      rule: 'broken-upload-file',
      message: uniqueWarnings.join('; '),
      detectedAt: new Date().toISOString(),
    });
  } else if (!runResult.aborted) {
    // An aborted run never heard back from the server, so it cannot say the condition is gone.
    removeRecommendation(cwd, 'broken-upload-file');
  }

  // Local prune of this project's otel directory. Runs inside the telemetryDir upload lock
  // main() already holds (the otel dir lives inside telemetryDir), so it is serialised
  // against another Stop run of this project without any new lock.
  if (config && config.otelEnabled) {
    const otelDir = resolveOtelDir(cwd, config);
    const retentionDays = resolveOtelNumber(config, 'otelRetentionDays');
    const pruned = pruneOtelDir(otelDir, retentionDays, hookSessionId, cwd, failedOtelPaths,
      blockedSummary ? blockedSummary.keptPaths : new Set());
    hookLog(HOOK_FILE, hookSessionId, 'result',
      `otel prune: deleted=${pruned.deleted} kept=${pruned.kept} failed=${pruned.failed} retentionDays=${retentionDays}`,
      cwd);
  }

  okfExternal.finish();

  // `target` closes the loop on every run, not just failing ones: the destination is entirely
  // config-driven, so a stale `serverUrl` uploading successfully to the wrong instance is
  // otherwise indistinguishable in the log from a correct one.
  hookLog(HOOK_FILE, hookSessionId, 'result',
    `done: uploaded=${uploadedCount} skipped=${skippedCount} failed=${failedCount} total=${filesToProcess.length}`
    + ` target=${formatServerOrigin(serverUrl)}`,
    cwd);
  runResult.uploaded = uploadedCount;
  return runResult;
}

// Not under --self-check-parsers: that check only loads the grammars.
if (!SELF_CHECK_PARSERS) main().catch((err) => {
  // Prefixed `exit:` like every other main() termination line, so a log reader can tell an
  // early exit from a crash without knowing which line came from which branch.
  hookLog(HOOK_FILE, null, 'error', `exit: unhandled error: ${err.message}`, null);
  process.stderr.write(`send-logs-hook error: ${err.message}\n`);
  // A `--run-job` crash must not read as `done` (0): any non-DD-5 code is a crash to the receiver.
  process.exit(runJobMode ? 1 : 0);
});
