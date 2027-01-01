// Type-only import — `claude-extractor.ts` owns the record shape because it is the module
// that consumes it (a hook record is an input to extraction). Nothing is
// imported the other way, so this introduces no cycle.
import type { HookEditRecord } from './claude-extractor';
import { parseShellChanges } from '@loghub/tool-monitor';
// Type-only import — the harness inventory extractors below consume an already-loaded,
// already-validated `HarnessSnapshotBody` (DD-9/DD-10); they never read artisyn lines
// themselves for this purpose any more.
import type { HarnessSnapshotBody } from './harness-snapshot';
import type { LineSource } from './body-blocks/line-source';
import { extractAlone, type LineExtractor } from './body-blocks/shared-walk';
import { OTEL_REASON_KEYS, OTEL_STATES } from './otel/otel-facts.constants';
import type { OtelStatusDto } from './otel/otel-facts.types';
import { ownString } from './own-string';

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
    return v as AnyRecord;
  }
  return null;
}

export function extractRepoUrls(lines: LineSource): string[] {
  return extractAlone(lines, repoUrlsExtractor());
}

/** {@link extractRepoUrls} for a shared pass. */
export function repoUrlsExtractor(): LineExtractor<string[]> {
  const seen = new Set<string>();
  const result: string[] = [];

  const readLine = (line: object): void => {
    const rec = line as AnyRecord;
    const git = asRecord(rec.git);
    // A project with no git repo at all has `git: null`; newer hooks then send a top-level
    // `cwd`, which stands in as the (local-path) repo identity source.
    const repo = git ? git.repo : rec.git === null ? rec.cwd : undefined;
    if (typeof repo !== 'string' || repo === '') return;
    if (seen.has(repo)) return;
    seen.add(repo);
    result.push(repo);
  };

  return {
    consumer: { kinds: null, line: readLine },
    result() {
      return result;
    },
  };
}

function stripIdeOpenedFiles(text: string): string {
  return text
    .replace(/<ide_opened_file>[\s\S]*?<\/ide_opened_file>/g, '')
    .trim();
}

function extractFilenameFromIdeTag(text: string): string | null {
  const match = text.match(/The user opened the file (.+?) in the IDE/);
  if (!match) return null;
  const fullPath = match[1].trim();
  // Handle both Windows (\) and Unix (/) separators
  return fullPath.split(/[/\\]/).pop() ?? fullPath;
}

export function extractFirstPrompt(lines: LineSource): string | null {
  return extractAlone(lines, firstPromptExtractor());
}

/** {@link extractFirstPrompt} for a shared pass. */
export function firstPromptExtractor(): LineExtractor<string | null> {
  let prompt: string | null = null;

  const readLine = (line: object): void | 'done' => {
    const rec = line as AnyRecord;
    let raw: string | null = null;

    if (
      (rec['event'] === 'prompt_start' || rec['event'] === 'prompt') &&
      typeof rec['prompt'] === 'string' &&
      rec['prompt'] !== ''
    ) {
      raw = rec['prompt'];
    } else if (rec['type'] === 'user') {
      if (typeof rec['text'] === 'string' && rec['text'] !== '')
        raw = rec['text'];
      else if (typeof rec['content'] === 'string' && rec['content'] !== '')
        raw = rec['content'];
    }

    if (raw === null) return;

    const stripped = stripIdeOpenedFiles(raw);
    if (stripped !== '') {
      prompt = ownString(stripped);
      return 'done';
    }

    // Prompt contained only <ide_opened_file> — fall back to the filename
    const filename = extractFilenameFromIdeTag(raw);
    prompt = ownString(filename ?? raw);
    return 'done';
  };

  return {
    consumer: { kinds: null, line: readLine },
    result() {
      return prompt;
    },
  };
}

const NON_ACTIVITY_LINE_TYPES = new Set([
  'hook-status',
  'system-context',
  'skill-definitions',
  'agent-definitions',
  'mcp-config',
  // The harness snapshot — `harness-snapshot` (full body) and `harness-snapshot-ref` (the
  // ref-only line most uploads carry) — is the hook's self-reported skill/agent/MCP/rule
  // inventory (DD-1 in docs/tasks/todo/2026-10-16-sysctx-skill-source/impl-plan.md). Neither
  // is session activity.
  'harness-snapshot',
  'harness-snapshot-ref',
  // The OKF snapshot — `okf-snapshot` (full body) and `okf-snapshot-ref` — is the hook's
  // inventory of the repo's knowledge-base bundles (DD-13 in
  // docs/tasks/todo/2026-10-27-okf-usage-tab/impl-plan.md). Neither is session activity.
  'okf-snapshot',
  'okf-snapshot-ref',
  // The external OKF snapshot (2026-12-11 okf-external-kb-bundles) — the hook's inventory of a
  // knowledge base outside the session repository. It carries no timestamp and is not activity.
  'okf-external-snapshot',
  // The code-inventory snapshot is a throttled repo-size report the hook prefixes
  // onto an upload, not session activity. Its `capturedAt`/`timestamp` can predate the
  // session by up to the 6h throttle window, so counting it would stretch the session's
  // start/end range.
  'code-inventory',
  // The hook's OTEL status report (2026-10-30 otel-shared-receiver, DD-16), appended at Stop
  // and SessionEnd. It describes the telemetry pipeline, not session activity.
  'otel-status',
]);

/** The `hook_event_name`s that say a session was opened or closed, not that it worked. */
const LIFECYCLE_EVENTS = new Set<unknown>(['SessionStart', 'SessionEnd']);

/** What one `artisyn` log says about the session's span; `combineSessionSpan` makes the span. */
export interface ArtisynTimeSpan {
  /** Not clamped to the end. */
  startTime: string | null;
  /** The last activity line that is not a lifecycle line. */
  activityEndTime: string | null;
  /** The last `SessionStart` / `SessionEnd` line. */
  lifecycleEndTime: string | null;
}

/**
 * The `artisyn` part of the "session time span" rule documented (with its worked examples,
 * which are the test cases) in `docs/knowledgebase/algorithms/session-time-span.md`.
 *
 * Only activity lines count: a line whose `type` is in {@link NON_ACTIVITY_LINE_TYPES}, or
 * whose `timestamp` is missing, empty or unparseable, is skipped.
 *
 * - `startTime` — the smallest timestamp among the `prompt_start` / legacy `prompt` lines
 *   (whatever their prompt text), so the idle gap between `SessionStart` (or a `/clear`) and
 *   the first submitted prompt is not part of the span. With no such line it falls back to
 *   the smallest timestamp of any activity line.
 * - `activityEndTime` / `lifecycleEndTime` — the largest timestamp of the activity lines
 *   without the lifecycle lines, and of the lifecycle lines alone.
 *
 * "Smallest"/"largest" are by parsed value, not file order. Each is `null` when no such line
 * has a usable timestamp.
 */
export function extractTimestampRange(lines: LineSource): ArtisynTimeSpan {
  return extractAlone(lines, timestampRangeExtractor());
}

/** {@link extractTimestampRange} for a shared pass. */
export function timestampRangeExtractor(): LineExtractor<ArtisynTimeSpan> {
  let minTs: number | null = null;
  let maxActivityTs: number | null = null;
  let maxLifecycleTs: number | null = null;
  let minPromptTs: number | null = null;

  const readLine = (line: object): void => {
    const rec = line as AnyRecord;
    if (NON_ACTIVITY_LINE_TYPES.has(rec['type'] as string)) return;
    const ts = rec['timestamp'];
    if (typeof ts !== 'string' || ts === '') return;
    const ms = Date.parse(ts);
    if (isNaN(ms)) return;
    if (minTs === null || ms < minTs) minTs = ms;
    if (
      rec['type'] === 'artisyn' &&
      LIFECYCLE_EVENTS.has(rec['hook_event_name'])
    ) {
      maxLifecycleTs = Math.max(maxLifecycleTs ?? ms, ms);
    } else {
      maxActivityTs = Math.max(maxActivityTs ?? ms, ms);
    }
    const isPromptLine =
      rec['event'] === 'prompt_start' || rec['event'] === 'prompt';
    if (isPromptLine && (minPromptTs === null || ms < minPromptTs)) {
      minPromptTs = ms;
    }
  };

  return {
    consumer: { kinds: null, line: readLine },
    result() {
      return {
        startTime: isoOrNull(minPromptTs ?? minTs),
        activityEndTime: isoOrNull(maxActivityTs),
        lifecycleEndTime: isoOrNull(maxLifecycleTs),
      };
    },
  };
}

function isoOrNull(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

export function extractGitBranch(lines: LineSource): string | null {
  return extractAlone(lines, gitBranchExtractor());
}

/** {@link extractGitBranch} for a shared pass. */
export function gitBranchExtractor(): LineExtractor<string | null> {
  let gitBranch: string | null = null;

  const readLine = (line: object): void | 'done' => {
    const git = asRecord((line as AnyRecord).git);
    const branch = git?.branch;
    if (typeof branch !== 'string' || branch === '') return;
    gitBranch = branch;
    return 'done';
  };

  return {
    consumer: { kinds: null, line: readLine },
    result() {
      return gitBranch;
    },
  };
}

export interface GitRoots {
  root: string | null;
  worktreeRoot: string | null;
}

/**
 * The two repo roots the hook uploads on `prompt_start` / `SessionStart`,
 * stored on `logs.git_repo_root` / `logs.git_worktree_root` exactly as
 * {@link extractGitBranch}'s result is stored on `logs.git_branch`.
 *
 * - `root` — `getGitRoot()`'s `--git-common-dir` answer, i.e. the *primary* checkout's root.
 * - `worktreeRoot` — `git rev-parse --show-toplevel`, which differs from `root` only inside a
 *   linked worktree. Without it every path of a worktree session normalises as out-of-repo.
 *
 * Both are `null` for an older hook that never sent them — which is not an error state: the
 * session simply stays un-normalised until an upload from an updated hook arrives, and
 * `renormaliseSessionChangedPaths()` then heals it from the stored raw paths.
 */
export function extractGitRoots(lines: LineSource): GitRoots {
  return extractAlone(lines, gitRootsExtractor());
}

/** {@link extractGitRoots} for a shared pass. */
export function gitRootsExtractor(): LineExtractor<GitRoots> {
  let root: string | null = null;
  let worktreeRoot: string | null = null;

  const readLine = (line: object): void | 'done' => {
    const git = asRecord((line as AnyRecord).git);
    if (git === null) return;
    if (root === null) {
      const value = git['root'];
      if (typeof value === 'string' && value !== '') root = value;
    }
    if (worktreeRoot === null) {
      const value = git['worktreeRoot'];
      if (typeof value === 'string' && value !== '') worktreeRoot = value;
    }
    if (root !== null && worktreeRoot !== null) return 'done';
  };

  return {
    consumer: { kinds: null, line: readLine },
    result() {
      return { root, worktreeRoot };
    },
  };
}

/**
 * One `code-inventory` snapshot: how big the tracked codebase was when the
 * hook last measured it. It is the denominator behind the report's "share of the codebase
 * touched" indicators, which is why a *history* is kept rather than one current row — a
 * report divides by the newest snapshot at or before its own period end.
 */
export interface CodeInventoryEvent {
  projectRoot: string | null;
  branch: string | null;
  commitSha: string | null;
  capturedAt: string;
  trackedFiles: number;
  trackedLines: number;
  trackedBinaryFiles: number;
}

/**
 * Extracts the newest `code-inventory` line of an artisyn upload, or `null`.
 *
 * Per-field `typeof` guards in the {@link extractHookStatus} style: neither logs route has a
 * DTO or a zod schema, so a hook that sends a half-built payload must be ignored here rather
 * than write a `NaN` row. The three counters and `capturedAt` are mandatory; `projectRoot`,
 * `branch` and `commitSha` are optional (a detached HEAD has no branch, a repo with no
 * commits has no sha).
 *
 * The *newest* line wins, not the first: an upload can carry more than one snapshot when the
 * previous run's prefix was never committed, and the later measurement is the true one.
 */
export function extractCodeInventory(
  lines: LineSource,
): CodeInventoryEvent | null {
  return extractAlone(lines, codeInventoryExtractor());
}

/** {@link extractCodeInventory} for a shared pass. */
export function codeInventoryExtractor(): LineExtractor<CodeInventoryEvent | null> {
  let best: CodeInventoryEvent | null = null;
  let bestMs = -Infinity;

  const readLine = (line: object): void => {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'code-inventory') return;

    const capturedAt =
      typeof rec['capturedAt'] === 'string'
        ? rec['capturedAt']
        : typeof rec['timestamp'] === 'string'
          ? rec['timestamp']
          : null;
    if (capturedAt === null) return;
    const capturedMs = Date.parse(capturedAt);
    if (isNaN(capturedMs)) return;

    if (
      typeof rec['trackedFiles'] !== 'number' ||
      typeof rec['trackedLines'] !== 'number'
    ) {
      return;
    }

    if (capturedMs < bestMs) return;
    bestMs = capturedMs;
    best = {
      projectRoot:
        typeof rec['projectRoot'] === 'string' && rec['projectRoot'] !== ''
          ? rec['projectRoot']
          : null,
      branch: typeof rec['branch'] === 'string' ? rec['branch'] : null,
      commitSha:
        typeof rec['commitSha'] === 'string' && rec['commitSha'] !== ''
          ? rec['commitSha']
          : null,
      capturedAt: new Date(capturedMs).toISOString(),
      trackedFiles: rec['trackedFiles'],
      trackedLines: rec['trackedLines'],
      trackedBinaryFiles:
        typeof rec['trackedBinaryFiles'] === 'number'
          ? rec['trackedBinaryFiles']
          : 0,
    };
  };

  return {
    consumer: { kinds: ['code-inventory'], line: readLine },
    result() {
      return best;
    },
  };
}

export interface HookStatusEvent {
  hookVersion: string;
  timestamp: string;
  logTail: string[];
  nonUploadableLogs: { file: string; reason: string }[];
  recommendations: { rule: string; message: string; detectedAt: string }[];
}

export function extractHookStatus(lines: LineSource): HookStatusEvent | null {
  return extractAlone(lines, hookStatusExtractor());
}

/** {@link extractHookStatus} for a shared pass. */
export function hookStatusExtractor(): LineExtractor<HookStatusEvent | null> {
  let status: HookStatusEvent | null = null;

  const readLine = (line: object): void | 'done' => {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'hook-status') return;

    const hookVersion = rec['hookVersion'];
    const timestamp = rec['timestamp'];
    if (typeof hookVersion !== 'string' || typeof timestamp !== 'string') {
      return;
    }

    const logTail = Array.isArray(rec['logTail'])
      ? (rec['logTail'] as unknown[]).filter(
          (l): l is string => typeof l === 'string',
        )
      : [];

    const nonUploadableLogs = Array.isArray(rec['nonUploadableLogs'])
      ? (rec['nonUploadableLogs'] as unknown[])
          .map((entry) => {
            const r = asRecord(entry);
            if (
              r === null ||
              typeof r['file'] !== 'string' ||
              typeof r['reason'] !== 'string'
            ) {
              return null;
            }
            return { file: r['file'], reason: r['reason'] };
          })
          .filter((v): v is { file: string; reason: string } => v !== null)
      : [];

    const recommendations = Array.isArray(rec['recommendations'])
      ? (rec['recommendations'] as unknown[])
          .map((entry) => {
            const r = asRecord(entry);
            if (
              r === null ||
              typeof r['rule'] !== 'string' ||
              typeof r['message'] !== 'string' ||
              typeof r['detectedAt'] !== 'string'
            ) {
              return null;
            }
            return {
              rule: r['rule'],
              message: r['message'],
              detectedAt: r['detectedAt'],
            };
          })
          .filter(
            (v): v is { rule: string; message: string; detectedAt: string } =>
              v !== null,
          )
      : [];

    // At most one hook-status line is expected per artisyn upload — the first one wins.
    status = {
      hookVersion,
      timestamp,
      logTail,
      nonUploadableLogs,
      recommendations,
    };
    return 'done';
  };

  return {
    consumer: { kinds: ['hook-status'], line: readLine },
    result() {
      return status;
    },
  };
}

/**
 * The latest `otel-status` event of an artisyn upload (2026-10-30 otel-shared-receiver,
 * DD-16, DD-28), normalised to the stored shape: `timestamp` is the event's own ISO time.
 */
export interface OtelStatusEvent extends OtelStatusDto {
  timestamp: string;
}

function nonNegativeInt(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0
    ? Math.floor(v)
    : 0;
}

function stringOrNull(v: unknown, maxChars: number): string | null {
  return typeof v === 'string' && v !== ''
    ? ownString(v.slice(0, maxChars))
    : null;
}

/** Longest `detail` / version string kept from an `otel-status` event. */
const OTEL_STATUS_TEXT_MAX = 255;

/**
 * The latest (by `timestamp`) well-formed `otel-status` line among `lines`, or null when there is
 * none — the pattern of {@link extractHookStatus}. A line needs a parseable `timestamp`; every
 * other field is normalised: an unknown `state` or a non-null unknown `reason` becomes
 * `unknown` (DD-28), counts below 0 or not numbers become 0, `forward` outside
 * `ok` / `degraded` / `off` becomes null. An artisyn log can carry one line per Stop plus one
 * at SessionEnd, so the newest one wins.
 */
export function extractOtelStatus(lines: LineSource): OtelStatusEvent | null {
  return extractAlone(lines, otelStatusExtractor());
}

/** {@link extractOtelStatus} for a shared pass. */
export function otelStatusExtractor(): LineExtractor<OtelStatusEvent | null> {
  let best: OtelStatusEvent | null = null;
  let bestMs = -Infinity;

  const readLine = (line: object): void => {
    const rec = line as AnyRecord;
    if (rec['type'] !== 'otel-status') return;
    const timestamp = rec['timestamp'];
    if (typeof timestamp !== 'string') return;
    const ms = Date.parse(timestamp);
    if (isNaN(ms) || ms < bestMs) return;

    const rawState = rec['state'];
    const state = (OTEL_STATES as readonly unknown[]).includes(rawState)
      ? (rawState as OtelStatusDto['state'])
      : 'unknown';
    const rawReason = rec['reason'];
    const reason =
      rawReason === null || rawReason === undefined
        ? null
        : (OTEL_REASON_KEYS as readonly unknown[]).includes(rawReason)
          ? (rawReason as NonNullable<OtelStatusDto['reason']>)
          : 'unknown';
    const received = asRecord(rec['received']) ?? {};
    const rawForward = rec['forward'];
    const forward =
      rawForward === 'ok' || rawForward === 'degraded' || rawForward === 'off'
        ? rawForward
        : null;

    best = {
      timestamp: new Date(ms).toISOString(),
      state,
      reason,
      detail: stringOrNull(rec['detail'], OTEL_STATUS_TEXT_MAX),
      received: {
        logs: nonNegativeInt(received['logs']),
        metrics: nonNegativeInt(received['metrics']),
        spans: nonNegativeInt(received['spans']),
        firstAt: stringOrNull(received['firstAt'], OTEL_STATUS_TEXT_MAX),
      },
      claudeVersion: stringOrNull(rec['claudeVersion'], OTEL_STATUS_TEXT_MAX),
      hookVersion: stringOrNull(rec['hookVersion'], OTEL_STATUS_TEXT_MAX),
      receiverVersion: stringOrNull(
        rec['receiverVersion'],
        OTEL_STATUS_TEXT_MAX,
      ),
      forward,
    };
    bestMs = ms;
  };

  return {
    consumer: { kinds: ['otel-status'], line: readLine },
    result() {
      return best;
    },
  };
}

// ---------------------------------------------------------------------------
// Harness element inventory — self-reported skill/rule/MCP inventory, mapped from the
// loaded harness snapshot (DD-9, DD-10; `harness-snapshot.ts`). These extractors only
// produce the *inventory* shape; usage/token attribution is computed separately from the
// `claude` transcript at ingest time (`claude-extractor.ts`).
// ---------------------------------------------------------------------------

const CLAUDE_RULES_PATH_MARKER = '.claude/rules/';

/**
 * Derives a stable rule "name" from a `.claude/rules/*.md` file path, mirroring the client's
 * own `normalizeRuleName()` (`client/src/viewer/pages/repository/session-log/log-parser.ts`):
 * basename, extension stripped. Kept in sync by convention rather than a shared import, since
 * `client/` and `server/` are isolated packages (see `client.md`).
 */
function ruleNameFromPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  const filename = parts[parts.length - 1] ?? normalized;
  return filename.replace(/\.md$/i, '');
}

export interface HarnessRuleInventoryEntry {
  name: string;
  path: string;
  /**
   * File size in bytes (`claudeMd.files[].bytes`), used as the "chars" denominator for the
   * first-assistant-message token split. `0` when the hook's payload
   * doesn't carry a numeric `bytes` field.
   */
  bytes: number;
}

/**
 * Rule inventory: classified server-side from the loaded snapshot's
 * `systemContext.files[]` (DD-10). Only files whose path contains `.claude/rules/` (any
 * depth, backslash-normalized for Windows-authored paths) count as rules;
 * `CLAUDE.md`/`CLAUDE.local.md` files are not rule rows.
 */
export function extractHarnessRuleInventory(
  body: HarnessSnapshotBody,
): HarnessRuleInventoryEntry[] {
  const seen = new Set<string>();
  const result: HarnessRuleInventoryEntry[] = [];
  const files = body.systemContext?.files;
  if (!Array.isArray(files)) return result;

  for (const file of files) {
    const rawPath = file?.path;
    if (typeof rawPath !== 'string' || rawPath === '') continue;
    const normalized = rawPath.replace(/\\/g, '/');
    if (!normalized.includes(CLAUDE_RULES_PATH_MARKER)) continue;

    const name = ruleNameFromPath(rawPath);
    if (name === '' || seen.has(name)) continue;
    seen.add(name);
    const bytes = typeof file?.bytes === 'number' ? file.bytes : 0;
    result.push({ name, path: rawPath, bytes });
  }
  return result;
}

export interface HarnessSkillInventoryEntry {
  name: string;
  /**
   * File size in bytes (`skills[].bytes`), used as the "chars" denominator for the
   * first-assistant-message token split. `0` when the hook's payload
   * doesn't carry a numeric `bytes` field.
   */
  bytes: number;
  /**
   * The snapshot skill entry's own `source` (DD-1/DD-10): `'project' | 'user' | 'plugin'`.
   * `null` only if a malformed entry's `source` isn't one of those three strings.
   */
  source: 'project' | 'user' | 'plugin' | null;
}

/**
 * Skill inventory: from the loaded snapshot's `skills[]` (DD-10). Workflow entries
 * (`kind === 'workflow'`) are left out — harness-usage tracks those as workflow runs, not
 * skill-context injections. Org-synced entries (`source === 'org-synced'`, hook 2.28.0+) are
 * left out too: the snapshot stores their bare name while usage is counted under the listing's
 * `<prefix>:<name>`, so including them would produce false "never used" rows.
 */
export function extractHarnessSkillInventory(
  body: HarnessSnapshotBody,
): HarnessSkillInventoryEntry[] {
  const seen = new Set<string>();
  const result: HarnessSkillInventoryEntry[] = [];
  if (!Array.isArray(body.skills)) return result;

  for (const skill of body.skills) {
    if (skill?.kind === 'workflow') continue;
    if (skill?.source === 'org-synced') continue;
    const name = skill?.name;
    if (typeof name !== 'string' || name === '' || seen.has(name)) continue;
    seen.add(name);
    const bytes = typeof skill?.bytes === 'number' ? skill.bytes : 0;
    const rawSource: unknown = skill?.source;
    const source =
      rawSource === 'project' || rawSource === 'user' || rawSource === 'plugin'
        ? rawSource
        : null;
    result.push({ name, bytes, source });
  }
  return result;
}

export interface HarnessMcpToolInventoryEntry {
  name: string;
  schemaSizeTokens: number;
}

export interface HarnessMcpServerInventoryEntry {
  name: string;
  /** `undefined` — the probe never ran for this snapshot (a ref-only resend, or an old hook). */
  connected: boolean | undefined;
  tools: HarnessMcpToolInventoryEntry[];
}

/**
 * MCP inventory: from the loaded snapshot's `mcpServers[]` (DD-10) — same shape as the
 * `mcp-config` event it replaces. The snapshot's top-level `perToolDetailSupported` capability
 * flag (DD-9 step 4) is read directly off the `HarnessSnapshotBody` by the ingest step, not
 * through this extractor, since it is no longer a per-event flag duplicated onto every server.
 */
export function extractHarnessMcpInventory(
  body: HarnessSnapshotBody,
): HarnessMcpServerInventoryEntry[] {
  const byName = new Map<string, HarnessMcpServerInventoryEntry>();
  if (!Array.isArray(body.mcpServers)) return [];

  for (const server of body.mcpServers) {
    const name = server?.name;
    if (typeof name !== 'string' || name === '') continue;

    const connected =
      typeof server?.connected === 'boolean' ? server.connected : undefined;

    const rawTools: unknown = server?.tools;
    const tools: HarnessMcpToolInventoryEntry[] = Array.isArray(rawTools)
      ? rawTools
          .map((t: unknown) => {
            const tool = asRecord(t);
            const toolName = tool?.['name'];
            if (typeof toolName !== 'string' || toolName === '') return null;
            const schemaSizeTokens =
              typeof tool?.['schemaSizeTokens'] === 'number'
                ? tool['schemaSizeTokens']
                : 0;
            return { name: toolName, schemaSizeTokens };
          })
          .filter((v): v is HarnessMcpToolInventoryEntry => v !== null)
      : [];

    // Last occurrence wins — matches the "last self-report wins" convention used for
    // hook-state columns elsewhere; a well-formed snapshot never repeats a server name.
    byName.set(name, { name, connected, tools });
  }
  return [...byName.values()];
}

// ---------------------------------------------------------------------------
// Hook-derived per-edit-call records — the only source of `+`/`-` and
// `change_kind` for delegated work, whose transcripts carry no usable `toolUseResult`.
//
// These are an *input to extraction*, never a patch applied to a computed row:
// `session_stats` and `session_changed_paths` are rebuilt purely from
// the transcript by both `logs.service.ts` and `recomputeAllSessionStats`, so anything
// merged into a finished row would be erased by the next recompute.
// ---------------------------------------------------------------------------

/**
 * Records grouped by the node they belong to, each node's records keyed by `tool_use_id`.
 *
 * `root` holds the records with **no** `agent_id`. That absence is normal attribution data,
 * not an old-install marker: a root-session `PostToolUse` payload carries no
 * `agent_id`/`agent_type` at all. A record with neither `tool_use_id` nor `agent_id` is what
 * an old install produces, and is dropped — matching by file path and call ordering would be
 * a guess, and it collapses outright on two writes of the same path in one turn.
 */
export interface HookEditRecordIndex {
  root: Map<string, HookEditRecord>;
  byAgentId: Map<string, Map<string, HookEditRecord>>;
  /** Total records indexed — `0` means "no coverage from this source", never an error. */
  total: number;
}

/** The empty index, shared by every "no artisyn log (yet)" call site. */
export const EMPTY_HOOK_EDIT_RECORDS: HookEditRecordIndex = {
  root: new Map(),
  byAgentId: new Map(),
  total: 0,
};

function readChangeKind(value: unknown): 'added' | 'modified' | null {
  return value === 'added' || value === 'modified' ? value : null;
}

/**
 * Reads the hook's derived per-call record off one `PostToolUse` event.
 *
 * The hook emits it as a nested `edit_result` object; the flat form is accepted as well so a
 * payload shape difference cannot silently drop coverage. `added`/`removed` stay `null`
 * unless both are numbers — a half-filled record is not a diff, and crediting it as `+0/−0`
 * would turn an uncovered call into a covered one.
 */
function readEditResultPayload(rec: AnyRecord): {
  added: number | null;
  removed: number | null;
  changeKind: 'added' | 'modified' | null;
  filePath: string | null;
} | null {
  const payload =
    asRecord(rec['edit_result']) ?? asRecord(rec['editResult']) ?? rec;

  const hasAny =
    typeof payload['added'] === 'number' ||
    typeof payload['removed'] === 'number' ||
    readChangeKind(payload['changeKind']) !== null ||
    typeof payload['filePath'] === 'string';
  if (!hasAny) return null;

  const bothCounts =
    typeof payload['added'] === 'number' &&
    typeof payload['removed'] === 'number';

  return {
    added: bothCounts ? (payload['added'] as number) : null,
    removed: bothCounts ? (payload['removed'] as number) : null,
    changeKind: readChangeKind(payload['changeKind']),
    filePath:
      typeof payload['filePath'] === 'string' && payload['filePath'] !== ''
        ? payload['filePath']
        : null,
  };
}

/**
 * Indexes every hook-derived edit record in one artisyn upload, by node and `tool_use_id`.
 *
 * Same per-field `typeof`-guard style as {@link extractCodeInventory}: the logs routes have
 * no DTO, so every field is checked rather than trusted. The first record for a given
 * `tool_use_id` wins — an upload can repeat an event, and the earliest is the real one.
 */
export function extractEditResultRecords(
  lines: LineSource,
): HookEditRecordIndex {
  return extractAlone(lines, editResultRecordsExtractor());
}

/** {@link extractEditResultRecords} for a shared pass. */
export function editResultRecordsExtractor(): LineExtractor<HookEditRecordIndex> {
  const index: HookEditRecordIndex = {
    root: new Map(),
    byAgentId: new Map(),
    total: 0,
  };

  const readLine = (line: object): void => {
    const rec = line as AnyRecord;
    if (rec['hook_event_name'] !== 'PostToolUse') return;

    // No `tool_use_id` — an old install. The record cannot be joined on call identity, and
    // matching on `(file_path, ordinal)` instead is explicitly not acceptable.
    const toolUseId = rec['tool_use_id'];
    if (typeof toolUseId !== 'string' || toolUseId === '') return;

    const payload = readEditResultPayload(rec);
    const shellChanges = parseShellChanges(rec['shell_result']);
    if (payload === null && shellChanges === null) return;

    const agentIdRaw = rec['agent_id'];
    const agentId =
      typeof agentIdRaw === 'string' && agentIdRaw !== '' ? agentIdRaw : null;

    const target =
      agentId === null
        ? index.root
        : (index.byAgentId.get(agentId) ??
          index.byAgentId.set(agentId, new Map()).get(agentId)!);

    if (target.has(toolUseId)) return;
    target.set(toolUseId, {
      toolUseId,
      agentId,
      ...(payload ?? {
        added: null,
        removed: null,
        changeKind: null,
        filePath: null,
      }),
      // Absent, not null: the records are hashed, and a new key would change every stored hash.
      ...(shellChanges === null ? {} : { shellChanges }),
    });
    index.total += 1;
  };

  return {
    consumer: { kinds: null, line: readLine },
    result() {
      return index;
    },
  };
}

/**
 * Picks the records belonging to one session node.
 *
 * A `claude` log is the root transcript and takes the un-attributed records. A
 * `claude-subagent` log is one agent, and its `sessions.session_id` is the transcript file's
 * name: `<agent-id>` for a `Task` sub-agent and `agent-<agent-id>` for a workflow agent
 * (`send-logs-hook.js` builds both). The hook's `agent_id` is matched against both spellings
 * so neither naming convention silently loses its coverage.
 */
export function selectEditResultRecordsForSession(
  index: HookEditRecordIndex,
  sessionId: string,
  isSubagentLog: boolean,
): ReadonlyMap<string, HookEditRecord> {
  if (!isSubagentLog) return index.root;
  const stripped = sessionId.startsWith('agent-')
    ? sessionId.slice('agent-'.length)
    : null;
  return (
    index.byAgentId.get(sessionId) ??
    (stripped !== null ? index.byAgentId.get(stripped) : undefined) ??
    index.byAgentId.get(`agent-${sessionId}`) ??
    EMPTY_HOOK_EDIT_RECORDS.root
  );
}
