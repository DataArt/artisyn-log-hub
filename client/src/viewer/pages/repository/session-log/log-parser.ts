import { readBinaryInfo } from '@loghub/binary-stub';
import type { RepoConfig } from '../../../../models/repositories';
import type { WorkflowRun } from '../../../../models/workflows';
import type { ModelPricingMap } from '../../../../models/pricing';
import type { HarnessSnapshot } from '../../../api';
import { computeCost, formatLocalTimestamp } from '../../../lib/format';
import type {
  AgentActivation,
  AssistantEvent,
  CallTokens,
  AssistantStep,
  ClaudeMdFile,
  CompactBoundary,
  FileAccess,
  FileCategoryStats,
  FileStats,
  ImageAccess,
  ImageStats,
  ToolCallDetail,
  ParsedSession,
  ProgressAgentEvent,
  PromptTurn,
  RuleInjection,
  SessionSummary,
  SkillDefinition,
  SkillInvocation,
  SubAgentNode,
  SystemCompactBoundaryEvent,
  TelemetryEvent,
  TokenBreakdown,
  TokenUsage,
  UserEvent,
} from './types';
import {
  callEffort,
  effortMixOf,
  mergeEffortMix,
  resolveAgentEffort,
} from './effort';
import {
  classifyInstructionRole,
  extractInstructionFiles,
  mergeInstructionFiles,
  rulesToInstructionFiles,
  toUserDisplayPath,
} from './instruction-files';
import {
  FILE_ERROR_MAX_CHARS,
  attributePermissionEvents,
  buildAllToolCalls,
  buildToolResultIndex,
  extractPermissionEvents,
  extractRawToolCalls,
  isFileToolName,
  toolSection,
  type ToolResultEntry,
} from './tool-calls';

export const BYTES_PER_TOKEN = 3.5;

/**
 * DD-16: `anthropic-skills:*` plugin entries are filtered out of every snapshot-derived
 * `skillDefinitions` map (and so out of the turn-chip resolution) — they are Claude's own bundled
 * skills, not something a session viewer needs to inspect.
 */
export const HIDDEN_SKILL_PREFIX = 'anthropic-skills:';

// Resolves the per-model chars-per-token estimation ratio, falling back to
// BYTES_PER_TOKEN when the model is unrecognized/third-party or no pricing
// map was supplied — silent fallback is acceptable (estimation-only figures).
export function resolveCharsPerToken(
  pricing: ModelPricingMap | undefined,
  model: string | null | undefined,
): number {
  return pricing?.[model ?? '']?.charsPerToken ?? BYTES_PER_TOKEN;
}

// ---------------------------------------------------------------------------
// Repo file-category utilities (keep in sync with server normaliseFilePath)
// ---------------------------------------------------------------------------

export const DEFAULT_REPO_CONFIG: RepoConfig = {
  fileCategories: [
    { name: 'knowledgebase', patterns: ['docs/knowledgebase/.*'] },
    { name: 'docs', patterns: ['docs/.*'] },
  ],
};

/**
 * Well-known top-level directory names that appear at the root of any repo
 * using this project's layout. Used as a fallback when repoRoot is unknown.
 */
const KNOWN_TOP_LEVEL_DIRS = [
  'server',
  'client',
  'doc',
  'hook',
  '.claude',
  'tests',
  'dist',
  '.playwright-work-folder',
];

/** Strips repoRoot prefix (case-insensitive), normalises separators, removes leading slash. */
export function normaliseClientPath(
  absolutePath: string,
  repoRoot: string,
): string {
  const abs = absolutePath.replace(/\\/g, '/');
  const root = repoRoot.replace(/\\/g, '/');
  if (root && abs.toLowerCase().startsWith(root.toLowerCase())) {
    return abs.slice(root.length).replace(/^\//, '');
  }
  // Fallback: when repoRoot is unknown, scan for a known top-level directory
  // segment and return from that point onward.
  if (!root) {
    for (const dir of KNOWN_TOP_LEVEL_DIRS) {
      const marker = `/${dir}/`;
      const idx = abs.indexOf(marker);
      if (idx !== -1) {
        return abs.slice(idx + 1); // strip leading '/'
      }
    }
  }
  return abs.replace(/^\//, '');
}

/** Returns the first matching category name or 'code' as fallback. */
export function resolveFileCategory(
  absolutePath: string,
  repoRoot: string,
  config: RepoConfig | null,
): string {
  const relativePath = normaliseClientPath(absolutePath, repoRoot);
  const categories = (config ?? DEFAULT_REPO_CONFIG).fileCategories;
  for (const cat of categories) {
    for (const pattern of cat.patterns) {
      try {
        if (new RegExp(pattern).test(relativePath)) {
          return cat.name;
        }
      } catch {
        // skip malformed pattern
      }
    }
  }
  return 'code';
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function summarizeToolCall(
  name: string,
  input: Record<string, unknown>,
): string {
  const s = (v: unknown) => String(v ?? '');
  switch (name) {
    case 'Read':
    case 'Edit':
    case 'Write':
    case 'MultiEdit': {
      const p = s(input.file_path);
      return p.length > 60 ? '…' + p.slice(-57) : p;
    }
    case 'Bash':
    case 'PowerShell': {
      // Description first (the model's own one-line label), else the first command line.
      const desc = s(input.description).trim();
      const line = desc !== '' ? desc : s(input.command).split('\n')[0];
      return line.length > 50 ? line.slice(0, 50) + '…' : line;
    }
    case 'Glob':
      return s(input.pattern);
    case 'Grep': {
      const pat = s(input.pattern);
      return pat.length > 40 ? pat.slice(0, 40) + '…' : pat;
    }
    case 'Agent': {
      const desc = s(input.description ?? input.prompt);
      return desc.length > 40 ? desc.slice(0, 40) + '…' : desc;
    }
    default:
      return '';
  }
}

function sumCtxTokens(usage: TokenUsage | undefined): number | null {
  if (!usage) return null;
  return (
    (usage.input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0)
  );
}

function coerceToObject(entry: unknown): Record<string, unknown> | null {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return null;
  }
  return entry as Record<string, unknown>;
}

function buildEventIndex(
  events: TelemetryEvent[],
): Map<string, TelemetryEvent> {
  const map = new Map<string, TelemetryEvent>();
  for (const e of events) {
    if (e.uuid) {
      map.set(e.uuid, e);
    }
  }
  return map;
}

/** Every position of a uuid in the log: a line repeated in a transcript keeps all of them. */
function buildUuidPositions(events: TelemetryEvent[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  events.forEach((e, i) => {
    if (!e.uuid) return;
    const list = map.get(e.uuid);
    if (list) list.push(i);
    else map.set(e.uuid, [i]);
  });
  return map;
}

/** The events of `uuids`, in log order. */
function eventsOfUuids(
  events: TelemetryEvent[],
  uuidPositions: Map<string, number[]>,
  uuids: Set<string>,
): TelemetryEvent[] {
  return [...uuids]
    .flatMap((uuid) => uuidPositions.get(uuid) ?? [])
    .sort((a, b) => a - b)
    .map((i) => events[i]);
}

function buildParentChildMap(events: TelemetryEvent[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const e of events) {
    if (!e.uuid || !e.parentUuid) continue;
    const children = map.get(e.parentUuid);
    if (children) {
      children.push(e.uuid);
    } else {
      map.set(e.parentUuid, [e.uuid]);
    }
  }
  return map;
}

function collectTurnUuids(
  startUuid: string,
  map: Map<string, string[]>,
  stopUuids?: Set<string>,
): Set<string> {
  const visited = new Set<string>();
  const queue: string[] = [startUuid];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    // Don't traverse into other top-level turns (prevents token accumulation)
    if (current !== startUuid && stopUuids?.has(current)) continue;
    const children = map.get(current);
    if (children) {
      for (const child of children) {
        if (!visited.has(child)) {
          queue.push(child);
        }
      }
    }
  }
  return visited;
}

function isQualifyingUserEvent(e: TelemetryEvent, isSubagent = false): boolean {
  if (e.type !== 'user') return false;
  if (!isSubagent && e.isSidechain === true) return false;
  if (e.isMeta === true) return false;
  const userEvent = e as UserEvent;
  // Sub-agent completion events carry toolUseResult.agentId — not user-typed prompts.
  if (userEvent.toolUseResult?.agentId) return false;
  const content = userEvent.message?.content;
  if (!content || content.length === 0) return false;
  // Slash commands are injected as strings.
  // Two formats exist depending on Claude Code version:
  //   old: starts with <command-name> — always filter (utility commands like /clear)
  //   new: starts with <command-message> — always qualify; this format is emitted for
  //        skill invocations (/task-post-impl-check-kb-actual, etc.) which represent
  //        real user intent regardless of whether command-args are present.
  // Workflow task-completion notifications injected by the harness are also strings
  // but start with <task-notification> — always filter.
  if (typeof content === 'string') {
    const trimmed = content.trimStart();
    if (trimmed.startsWith('<command-name>')) return false;
    if (trimmed.startsWith('<task-notification>')) return false;
    if (trimmed.startsWith('<command-message>')) return true;
    return true;
  }
  return content.some((block) => block.type === 'text');
}

/**
 * Same eligibility checks as `isQualifyingUserEvent` (type/sidechain/meta/agentId/non-empty
 * content), but does NOT filter out `<command-name>`-prefixed string content — such an event
 * still marks a turn boundary for work-time purposes even though it doesn't count as a
 * qualifying "prompt".
 *
 * A `<task-notification>` is NOT a boundary: when a turn launches a background agent or
 * workflow, the main thread stops, and the harness later wakes it with a notification to finish
 * the job. That continuation is still the work the user's prompt asked for, so the turn runs
 * from the prompt to the last answer before the next prompt — the same rule as the server's
 * `computeWorkTime`. A notification nobody answers adds nothing (there is no assistant event
 * after it).
 */
function isTurnBoundaryUserEvent(
  e: TelemetryEvent,
  isSubagent = false,
): boolean {
  if (e.type !== 'user') return false;
  if (!isSubagent && e.isSidechain === true) return false;
  if (e.isMeta === true) return false;
  const userEvent = e as UserEvent;
  if (userEvent.toolUseResult?.agentId) return false;
  const content = userEvent.message?.content;
  if (!content || content.length === 0) return false;
  if (typeof content === 'string') {
    return !content.trimStart().startsWith('<task-notification>');
  }
  return content.some((block) => block.type === 'text');
}

/**
 * A directly-activated (non-workflow) agent whose full transcript is available in
 * `subagentLogs` gets its ENTIRE cost priced independently via `computeTurnDirectAgentCost`
 * (client-side, from that full transcript). Its own completion event's inline
 * `toolUseResult.usage` — a subset of that same transcript (typically just the final call) — must
 * therefore be excluded from any "main" token rollup, or it is double-counted: once here, once as
 * part of the complete per-agent total. Workflow agents are exempted: they aren't repriced via
 * `computeTurnDirectAgentCost`, only via the separate (aggregate, rough) workflow-cost estimate, so
 * their inline-usage fold into "main" is intentionally left as the only per-token-type-detail
 * source available for them (see `session-log-view.md`'s token-counting table).
 */
function isAgentUsagePricedElsewhere(
  agentId: string,
  workflowAgentIds: Set<string>,
  pricedAgentIds: PricedAgentIds | undefined,
): boolean {
  if (workflowAgentIds.has(agentId)) return false;
  return !!pricedAgentIds?.has(agentId);
}

/**
 * The agent ids priced from their own transcript: the manifest's known sub-agent ids when given
 * (stable while parts load), else the loaded `subagentLogs` keys.
 */
type PricedAgentIds = Pick<ReadonlySet<string>, 'has'>;

/**
 * Splits one `usage` object's cache-creation tokens into the 5m / 1h TTL buckets.
 *
 * `usage.cache_creation` is authoritative when present; older transcripts only carry the
 * flat `cache_creation_input_tokens`, and those tokens all go to the 5m bucket. Either
 * way `write5m + write1h === cache_creation_input_tokens`, which is what makes the
 * `TokenBreakdown` invariant hold at every level.
 *
 * Twin of `splitCacheCreationTokens()` in `server/src/logs/claude-extractor.ts` — keep
 * the two in sync.
 */
function splitCacheWrite(u: TokenUsage): { write5m: number; write1h: number } {
  const total = u.cache_creation_input_tokens ?? 0;
  const cc = u.cache_creation;
  if (cc) {
    const write5m = cc.ephemeral_5m_input_tokens ?? 0;
    const write1h = cc.ephemeral_1h_input_tokens ?? 0;
    if (write5m + write1h > 0) return { write5m, write1h };
  }
  return { write5m: total, write1h: 0 };
}

/**
 * Billed web-search requests in one `usage` object. `web_fetch_requests` is not
 * billed and is deliberately ignored.
 */
function webSearchRequestsOf(u: TokenUsage): number {
  return u.server_tool_use?.web_search_requests ?? 0;
}

/**
 * Fast-mode split of one `usage` object's input/output tokens.
 *
 * `usage.speed` applies to the whole response, so a `'fast'` response contributes all of
 * its input/output to the fast buckets and a standard one contributes none. The buckets
 * stay **subsets** of the grand totals, which is what `computeCost`'s surcharge form
 * requires. Twin of the `usage->>'speed'` handling in `server/src/logs/claude-extractor.ts`.
 */
function splitFastTokens(u: TokenUsage): {
  inputFast: number;
  outputFast: number;
} {
  if (u.speed !== 'fast') return { inputFast: 0, outputFast: 0 };
  return {
    inputFast: u.input_tokens ?? 0,
    outputFast: u.output_tokens ?? 0,
  };
}

/** Builds a `TokenBreakdown` from a single raw `usage` object. */
function breakdownFromUsage(u: TokenUsage): TokenBreakdown {
  const { write5m, write1h } = splitCacheWrite(u);
  const fast = splitFastTokens(u);
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite: u.cache_creation_input_tokens ?? 0,
    cacheWrite5m: write5m,
    cacheWrite1h: write1h,
    webSearchRequests: webSearchRequestsOf(u),
    inputFast: fast.inputFast,
    outputFast: fast.outputFast,
    calls: [callFromUsage(u)],
  };
}

/**
 * One raw `usage` object as a single priced call (DD14) — the per-call record that lets
 * `computeCost` apply prompt-length tiers per request. Its fields are the same per-usage
 * figures the aggregate sums add, so the calls of a breakdown always sum to its totals.
 */
function callFromUsage(u: TokenUsage): CallTokens {
  const { write5m, write1h } = splitCacheWrite(u);
  const fast = splitFastTokens(u);
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite5m: write5m,
    cacheWrite1h: write1h,
    inputFast: fast.inputFast,
    outputFast: fast.outputFast,
  };
}

/**
 * Concatenates the per-call lists of two breakdowns being merged. When either side has no
 * call data (a `session_stats` fallback) the merged breakdown has none either, so it is
 * priced on the aggregate path rather than per call over an incomplete list.
 */
export function concatCalls(
  a: CallTokens[] | undefined,
  b: CallTokens[] | undefined,
): CallTokens[] | undefined {
  if (a === undefined || b === undefined) return undefined;
  return [...a, ...b];
}

/**
 * Maps each response key (`message.id`, else the line's uuid) to the uuid of its LAST
 * usage-carrying assistant line within `uuidSet` — the line whose usage is counted.
 */
function lastUsageUuidByMessage(
  events: TelemetryEvent[],
  uuidSet: Set<string>,
): Map<string, string> {
  const last = new Map<string, string>();
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    if (!e.uuid || !uuidSet.has(e.uuid)) continue;
    const ae = e as AssistantEvent;
    if (!ae.message?.usage) continue;
    last.set(ae.message.id ?? e.uuid, e.uuid);
  }
  return last;
}

function sumTokenBreakdown(
  events: TelemetryEvent[],
  uuidSet: Set<string>,
  workflowAgentIds: Set<string>,
  subagentLogs: PricedAgentIds | undefined,
): TokenBreakdown | null {
  let contributingCount = 0;
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cacheWrite5m = 0;
  let cacheWrite1h = 0;
  let webSearchRequests = 0;
  let inputFast = 0;
  let outputFast = 0;
  const calls: CallTokens[] = [];
  // One API response can be split across multiple transcript lines — one per content
  // block (thinking/tool_use/text). Dedupe by message.id (falling back to the line's own
  // uuid when absent, which is unique per line and so never collides) so usage is counted
  // once per response, from its LAST line — a sub-agent's first block line carries a
  // partial mid-stream output_tokens. Matches claude-extractor.ts /
  // repositories.controller.ts.
  const lastUsageUuid = lastUsageUuidByMessage(events, uuidSet);

  for (const e of events) {
    if (!e.uuid || !uuidSet.has(e.uuid)) continue;

    if (e.type === 'assistant') {
      const ae = e as AssistantEvent;
      if (!ae.message?.usage) continue;
      if (lastUsageUuid.get(ae.message.id ?? e.uuid) !== e.uuid) continue;
      const u = ae.message.usage;
      const ttl = splitCacheWrite(u);
      const fast = splitFastTokens(u);
      input += u.input_tokens ?? 0;
      output += u.output_tokens ?? 0;
      cacheRead += u.cache_read_input_tokens ?? 0;
      cacheWrite += u.cache_creation_input_tokens ?? 0;
      cacheWrite5m += ttl.write5m;
      cacheWrite1h += ttl.write1h;
      webSearchRequests += webSearchRequestsOf(u);
      inputFast += fast.inputFast;
      outputFast += fast.outputFast;
      calls.push(callFromUsage(u));
      contributingCount++;
    } else if (e.type === 'user') {
      const ue = e as UserEvent;
      if (!ue.toolUseResult?.agentId || !ue.toolUseResult.usage) continue;
      if (
        isAgentUsagePricedElsewhere(
          ue.toolUseResult.agentId,
          workflowAgentIds,
          subagentLogs,
        )
      )
        continue;
      const u = ue.toolUseResult.usage;
      const ttl = splitCacheWrite(u);
      const fast = splitFastTokens(u);
      input += u.input_tokens ?? 0;
      output += u.output_tokens ?? 0;
      cacheRead += u.cache_read_input_tokens ?? 0;
      cacheWrite += u.cache_creation_input_tokens ?? 0;
      cacheWrite5m += ttl.write5m;
      cacheWrite1h += ttl.write1h;
      webSearchRequests += webSearchRequestsOf(u);
      inputFast += fast.inputFast;
      outputFast += fast.outputFast;
      calls.push(callFromUsage(u));
      contributingCount++;
    }
  }

  return contributingCount > 0
    ? {
        input,
        output,
        cacheRead,
        cacheWrite,
        cacheWrite5m,
        cacheWrite1h,
        webSearchRequests,
        inputFast,
        outputFast,
        calls,
      }
    : null;
}

/**
 * Like {@link sumTokenBreakdown}, but sums **only** this turn's own `assistant` events.
 *
 * It deliberately omits both folds that `sumTokenBreakdown` performs — the sub-agent
 * `toolUseResult.usage` fold and (at the call site) the workflow `session_stats` fold —
 * so the result describes the main thread's own cache traffic. That is what the per-turn
 * cache read ratio needs: a turn that delegated everything to sub-agents has no cache
 * traffic of its own and must read `n/a`, not the children's blended ratio.
 */
function sumOwnAssistantTokenBreakdown(
  events: TelemetryEvent[],
  uuidSet: Set<string>,
): TokenBreakdown | null {
  let contributingCount = 0;
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cacheWrite5m = 0;
  let cacheWrite1h = 0;
  let webSearchRequests = 0;
  let inputFast = 0;
  let outputFast = 0;
  const calls: CallTokens[] = [];
  // Same last-line-per-message.id dedupe as sumTokenBreakdown.
  const lastUsageUuid = lastUsageUuidByMessage(events, uuidSet);

  for (const e of events) {
    if (e.type !== 'assistant') continue;
    if (!e.uuid || !uuidSet.has(e.uuid)) continue;
    const ae = e as AssistantEvent;
    if (!ae.message?.usage) continue;
    if (lastUsageUuid.get(ae.message.id ?? e.uuid) !== e.uuid) continue;
    const u = ae.message.usage;
    const ttl = splitCacheWrite(u);
    const fast = splitFastTokens(u);
    input += u.input_tokens ?? 0;
    output += u.output_tokens ?? 0;
    cacheRead += u.cache_read_input_tokens ?? 0;
    cacheWrite += u.cache_creation_input_tokens ?? 0;
    cacheWrite5m += ttl.write5m;
    cacheWrite1h += ttl.write1h;
    webSearchRequests += webSearchRequestsOf(u);
    inputFast += fast.inputFast;
    outputFast += fast.outputFast;
    calls.push(callFromUsage(u));
    contributingCount++;
  }

  return contributingCount > 0
    ? {
        input,
        output,
        cacheRead,
        cacheWrite,
        cacheWrite5m,
        cacheWrite1h,
        webSearchRequests,
        inputFast,
        outputFast,
        calls,
      }
    : null;
}

function extractFilePathFromToolCall(
  name: 'Read' | 'Edit' | 'Write' | 'MultiEdit' | 'Glob',
  input: Record<string, unknown>,
): string {
  if (name === 'Glob') {
    return (input.pattern as string) ?? '';
  }
  return (input.file_path as string) ?? '';
}

/**
 * DD-22: joins the log's permission events to its calls (flags set on `calls` in place) and
 * returns how many stayed unattributed. Without `calls`, every call of the log is built just
 * for the count (a sub-agent log whose own nodes are parsed elsewhere).
 */
function attributeLogPermissions(
  events: TelemetryEvent[],
  calls?: ToolCallDetail[],
): number {
  const permEvents = extractPermissionEvents(events);
  if (permEvents.length === 0) return 0;
  const targets =
    calls ??
    buildAllToolCalls(
      extractRawToolCalls(events),
      buildToolResultIndex(events),
    );
  return attributePermissionEvents(permEvents, targets).unattributed;
}

/** Glob match count: the length of a JSON-array result, else undefined. */
function globMatchCount(
  result: ToolResultEntry | undefined,
): number | undefined {
  if (!result || result.isBinary) return undefined;
  try {
    const parsed: unknown = JSON.parse(result.content);
    return Array.isArray(parsed) ? parsed.length : undefined;
  } catch {
    return undefined;
  }
}

function estimateImageInputTokens(width: number, height: number): number {
  // Scale to fit within 1568×1568 (Claude's max image dimension)
  let w = width;
  let h = height;
  const maxEdge = Math.max(w, h);
  if (maxEdge > 1568) {
    const scale = 1568 / maxEdge;
    w = Math.floor(w * scale);
    h = Math.floor(h * scale);
  }
  // Approximate Claude vision token formula: pixel_area / 750 + base
  return Math.round((w * h) / 750 + 1024);
}

function extractImagesInTurn(
  events: TelemetryEvent[],
  uuidSet: Set<string>,
  toolCalls: Array<{
    id: string;
    name: string;
    input: Record<string, unknown>;
  }>,
): ImageAccess[] {
  const toolIdToName = new Map<string, string>();
  for (const call of toolCalls) {
    toolIdToName.set(call.id, call.name);
  }

  const images: ImageAccess[] = [];
  for (const e of events) {
    if (e.type !== 'user') continue;
    if (!e.uuid || !uuidSet.has(e.uuid)) continue;
    const ue = e as UserEvent;
    const content = ue.message?.content;
    if (!content || typeof content === 'string') continue;
    for (const block of content) {
      if (block.type !== 'tool_result') continue;
      const c = block.content;
      if (!Array.isArray(c)) continue;
      const toolName = block.tool_use_id
        ? (toolIdToName.get(block.tool_use_id) ?? '')
        : '';
      for (const item of c) {
        const imgBlock = item as {
          type?: string;
          source?: {
            type?: string;
            media_type?: string;
            data?: string;
            bytes?: unknown;
            width?: unknown;
            height?: unknown;
          };
        };
        if (imgBlock.type !== 'image') continue;
        if (imgBlock.source?.type !== 'base64') continue;
        const mediaType = imgBlock.source.media_type ?? 'image/png';
        // Stub fields (bytes/width/height) written by the hook or the server ingest strip come
        // first; an unstripped payload falls back to decoding `data` (PNG and JPEG headers).
        const info = readBinaryInfo(imgBlock.source);
        const bytes = info?.bytes ?? 0;
        const dims =
          info?.width !== undefined && info.height !== undefined
            ? { width: info.width, height: info.height }
            : null;
        const estInputTokens =
          dims !== null
            ? estimateImageInputTokens(dims.width, dims.height)
            : undefined;
        images.push({
          toolName,
          mediaType,
          bytes,
          ...(dims ?? {}),
          ...(estInputTokens !== undefined ? { estInputTokens } : {}),
        });
      }
    }
  }
  return images;
}

// Skills inject their content as a child isMeta=true user event following the tool_result.
// The tool_result itself only contains "Launching skill: X" — we need the child event.
function extractSkillContentBytes(
  toolCallId: string,
  resultIndex: Map<string, ToolResultEntry>,
  parentChildMap: Map<string, string[]>,
  eventIndex: Map<string, TelemetryEvent>,
): number | undefined {
  // Step 1: the UUID of the user event that holds this tool_result (DD-2 result index)
  const toolResultUuid = resultIndex.get(toolCallId)?.uuid;
  if (!toolResultUuid) return undefined;

  // Step 2: walk immediate children looking for isMeta user events with text content
  const children = parentChildMap.get(toolResultUuid) ?? [];
  let totalBytes = 0;
  for (const childUuid of children) {
    const child = eventIndex.get(childUuid);
    if (!child || child.type !== 'user') continue;
    const ue = child as UserEvent;
    if (ue.isMeta !== true) continue;
    const content = ue.message?.content;
    if (!content) continue;
    const encoder = new TextEncoder();
    if (typeof content === 'string') {
      totalBytes += encoder.encode(content).length;
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (block.type === 'text' && typeof block.text === 'string') {
          totalBytes += encoder.encode(block.text).length;
        }
      }
    }
  }
  return totalBytes > 0 ? totalBytes : undefined;
}

function normalizeRuleName(displayPath: string): string {
  const normalized = displayPath.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return displayPath;
  const filename = parts[parts.length - 1].replace(/\.md$/i, '');
  // For CLAUDE.md-style files, use the parent directory as the label
  if (filename.toUpperCase() === 'CLAUDE' && parts.length > 1) {
    return parts[parts.length - 2];
  }
  return filename;
}

function extractRulesInjected(
  events: TelemetryEvent[],
  uuidSet: Set<string>,
  charsPerToken: number,
): RuleInjection[] {
  const seen = new Set<string>();
  const result: RuleInjection[] = [];
  for (const e of events) {
    if (!e.uuid || !uuidSet.has(e.uuid)) continue;
    if (e.type !== 'attachment') continue;
    const ae = e as {
      type: string;
      uuid?: string;
      attachment?: {
        type?: string;
        path?: string;
        displayPath?: string;
        content?: { type?: string; content?: string };
      };
    };
    if (ae.attachment?.type !== 'nested_memory') continue;
    const raw = ae.attachment.displayPath ?? ae.attachment.path ?? '';
    const label = normalizeRuleName(raw);
    if (!label || seen.has(label)) continue;
    seen.add(label);
    const fileType = ae.attachment.content?.type;
    // A User-type file lives under the home directory: never keep its absolute path.
    const path =
      fileType?.toLowerCase() === 'user'
        ? toUserDisplayPath(ae.attachment.path ?? raw)
        : raw;
    const text = ae.attachment.content?.content ?? '';
    const bytes = text ? new TextEncoder().encode(text).length : undefined;
    result.push({
      name: label,
      ...(path && { path }),
      ...(fileType && { type: fileType }),
      ...(bytes !== undefined &&
        bytes > 0 && {
          bytes,
          estTokens: Math.round(bytes / charsPerToken),
        }),
    });
  }
  return result;
}

function extractAgentActivations(
  events: TelemetryEvent[],
  uuidSet: Set<string>,
): AgentActivation[] {
  // Collect Agent tool_use ids + description from assistant events in this turn
  const agentCallInfo = new Map<
    string,
    {
      description?: string;
      agentName?: string;
      agentType?: string;
      effortRequested?: string;
      spawnEffort: string | null;
    }
  >();
  for (const e of events) {
    if (e.type !== 'assistant' || !e.uuid || !uuidSet.has(e.uuid)) continue;
    const ae = e as AssistantEvent;
    if (!ae.message?.content || typeof ae.message.content === 'string')
      continue;
    for (const block of ae.message.content) {
      if (
        block.type === 'tool_use' &&
        block.name &&
        toolSection(block.name) === 'agent' &&
        block.id
      ) {
        const name = block.input?.name;
        const subagentType = block.input?.subagent_type;
        const effortInput = block.input?.effort;
        agentCallInfo.set(block.id, {
          description: block.input?.description as string | undefined,
          ...(typeof name === 'string' && name && { agentName: name }),
          ...(typeof subagentType === 'string' &&
            subagentType && { agentType: subagentType }),
          ...(typeof effortInput === 'string' &&
            effortInput && { effortRequested: effortInput }),
          spawnEffort: callEffort(ae),
        });
      }
    }
  }

  if (agentCallInfo.size === 0) return [];

  const activations: AgentActivation[] = [];
  for (const e of events) {
    if (e.type !== 'user' || !e.uuid || !uuidSet.has(e.uuid)) continue;
    const ue = e as UserEvent;
    if (!ue.toolUseResult?.agentId) continue;

    // Match to an Agent tool_use in this turn via tool_result content block
    let toolUseId: string | undefined;
    const msgContent = ue.message?.content;
    if (Array.isArray(msgContent)) {
      for (const block of msgContent) {
        if (
          block.type === 'tool_result' &&
          block.tool_use_id &&
          agentCallInfo.has(block.tool_use_id)
        ) {
          toolUseId = block.tool_use_id;
          break;
        }
      }
    }
    if (!toolUseId) continue;

    const info = agentCallInfo.get(toolUseId);
    const result = ue.toolUseResult as UserEvent['toolUseResult'] & {
      prompt?: string;
      content?: Array<{ type: string; text?: string }>;
    };
    const u = result?.usage;
    const tokens: TokenBreakdown | undefined = u
      ? breakdownFromUsage(u)
      : undefined;
    const resultText = result?.content?.find((c) => c.type === 'text')?.text;

    // Real timing: the completion event timestamp is the agent END; subtracting
    // the reported duration yields the START. These drive step ordering and
    // sequential-vs-parallel detection in the charts.
    const durationMs = result?.totalDurationMs;
    const endParsed =
      typeof ue.timestamp === 'string' ? Date.parse(ue.timestamp) : NaN;
    const endMs = !Number.isNaN(endParsed) ? endParsed : undefined;
    const startMs =
      endMs !== undefined && durationMs !== undefined
        ? endMs - durationMs
        : undefined;

    activations.push({
      toolUseId,
      agentId: result?.agentId ?? '',
      ...(info?.description !== undefined && { description: info.description }),
      ...(info?.agentName !== undefined && { agentName: info.agentName }),
      ...(info?.agentType !== undefined && { agentType: info.agentType }),
      ...(info?.effortRequested !== undefined && {
        effortRequested: info.effortRequested,
      }),
      ...(info !== undefined && { spawnEffort: info.spawnEffort }),
      prompt: result?.prompt ?? '',
      ...(resultText !== undefined && { resultText }),
      ...(tokens !== undefined && { tokens }),
      ...(result?.totalTokens !== undefined && {
        totalTokens: result.totalTokens,
      }),
      ...(durationMs !== undefined && { durationMs }),
      ...(endMs !== undefined && { endMs }),
      ...(startMs !== undefined && { startMs }),
    });
  }

  return activations;
}

function buildSubAgentTree(
  progressEvents: ProgressAgentEvent[],
  completionMap: Map<string, UserEvent>,
  eventIndex: Map<string, TelemetryEvent>,
  subagentStats?: Record<string, SubagentStatEntry>,
  subagentMeta?: SubagentMetaMap,
): SubAgentNode[] {
  // Group progress events by agentId
  const grouped = new Map<string, ProgressAgentEvent[]>();
  for (const pe of progressEvents) {
    const agentId = pe.data.agentId;
    const group = grouped.get(agentId);
    if (group) {
      group.push(pe);
    } else {
      grouped.set(agentId, [pe]);
    }
  }

  // Build node map: only include agents that have at least one event with a non-empty prompt
  const nodeMap = new Map<string, SubAgentNode>();
  const representativeEvent = new Map<string, ProgressAgentEvent>();

  for (const [agentId, events] of grouped) {
    const representative = events.find(
      (pe) => pe.data.prompt && pe.data.prompt.trim() !== '',
    );
    if (!representative) continue;

    representativeEvent.set(agentId, representative);

    // Find model from first event with data.message.type === 'assistant'
    const modelEvent = events.find(
      (pe) => pe.data.message?.type === 'assistant',
    );
    const model = modelEvent?.data.message?.message?.model;

    // Attach tokens and durationMs from completionMap
    const completion = completionMap.get(agentId);
    let tokens: TokenBreakdown | undefined;
    let durationMs: number | undefined;
    if (completion?.toolUseResult?.usage) {
      tokens = breakdownFromUsage(completion.toolUseResult.usage);
    }
    // Fallback: Workflow agents don't embed usage in toolUseResult; use session_stats.
    if (!tokens && subagentStats) {
      const stats = subagentStats[`agent-${agentId}`];
      if (stats) tokens = statsToTokenBreakdown(stats);
    }
    if (completion?.toolUseResult?.totalDurationMs !== undefined) {
      durationMs = completion.toolUseResult.totalDurationMs;
    }

    const otelCostUsd = subagentOtelCost(subagentStats, agentId);
    const node: SubAgentNode = {
      agentId,
      prompt: representative.data.prompt!,
      ...(model !== undefined && { model }),
      ...(tokens !== undefined && { tokens }),
      ...(otelCostUsd !== null && { otelCostUsd }),
      ...(durationMs !== undefined && { durationMs }),
      ...(representative.toolUseID !== undefined && {
        toolUseID: representative.toolUseID,
      }),
      ...(representative.parentToolUseID !== undefined && {
        parentToolUseID: representative.parentToolUseID,
      }),
      ...subagentMetaFields(subagentMeta, agentId),
      children: [],
    };

    nodeMap.set(agentId, node);
  }

  // Determine parent-child relationships
  const childOf = new Map<string, string>(); // childAgentId -> parentAgentId

  // Build toolUseID -> agentId map for primary nesting
  const toolUseIdToAgentId = new Map<string, string>();
  for (const [agentId, node] of nodeMap) {
    if (node.toolUseID) {
      toolUseIdToAgentId.set(node.toolUseID, agentId);
    }
  }

  for (const [agentId, node] of nodeMap) {
    // Primary: parentToolUseID matches another agent's toolUseID
    if (node.parentToolUseID) {
      const parentAgentId = toolUseIdToAgentId.get(node.parentToolUseID);
      if (
        parentAgentId &&
        parentAgentId !== agentId &&
        nodeMap.has(parentAgentId)
      ) {
        childOf.set(agentId, parentAgentId);
        continue;
      }
    }

    // Fallback: trace parentUuid chain upward
    const repEvent = representativeEvent.get(agentId);
    if (!repEvent) continue;

    let currentUuid = repEvent.parentUuid;
    while (currentUuid) {
      const ancestor = eventIndex.get(currentUuid);
      if (!ancestor) break;

      // Check if this ancestor is an agent_progress event for a different agentId
      if (ancestor.type === 'progress') {
        const ancPe = ancestor as ProgressAgentEvent;
        if (
          ancPe.data?.type === 'agent_progress' &&
          ancPe.data.agentId !== agentId &&
          nodeMap.has(ancPe.data.agentId)
        ) {
          childOf.set(agentId, ancPe.data.agentId);
          break;
        }
      }

      currentUuid = ancestor.parentUuid;
    }
  }

  // Attach children to parents
  for (const [agentId, parentAgentId] of childOf) {
    const parent = nodeMap.get(parentAgentId);
    const child = nodeMap.get(agentId);
    if (parent && child) {
      parent.children.push(child);
    }
  }

  // Return only root-level nodes
  const roots: SubAgentNode[] = [];
  for (const agentId of nodeMap.keys()) {
    if (!childOf.has(agentId)) {
      roots.push(nodeMap.get(agentId)!);
    }
  }

  return roots;
}

// ---------------------------------------------------------------------------
// Lightweight token extraction for sub-agent logs (no full turn parsing)
// ---------------------------------------------------------------------------

export function extractSubagentStats(logs: Record<string, unknown>[]): {
  model: string | null;
  tokens: TokenBreakdown;
} {
  let model: string | null = null;
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let cacheWrite5m = 0;
  let cacheWrite1h = 0;
  let webSearchRequests = 0;
  let inputFast = 0;
  let outputFast = 0;
  const calls: CallTokens[] = [];

  for (const rec of logs) {
    if (rec['type'] !== 'assistant') continue;
    const msg = rec['message'] as
      | { usage?: TokenUsage; model?: string }
      | undefined;
    if (!msg) continue;
    if (model === null && typeof msg.model === 'string')
      model = msg.model.replace(/-\d{8}$/, '');
    const u = msg.usage;
    if (u) {
      const ttl = splitCacheWrite(u);
      const fast = splitFastTokens(u);
      input += u.input_tokens ?? 0;
      output += u.output_tokens ?? 0;
      cacheRead += u.cache_read_input_tokens ?? 0;
      cacheWrite += u.cache_creation_input_tokens ?? 0;
      cacheWrite5m += ttl.write5m;
      cacheWrite1h += ttl.write1h;
      webSearchRequests += webSearchRequestsOf(u);
      inputFast += fast.inputFast;
      outputFast += fast.outputFast;
      // One call per usage-carrying record — the same records the sums above add.
      calls.push(callFromUsage(u));
    }
  }

  return {
    model,
    tokens: {
      input,
      output,
      cacheRead,
      cacheWrite,
      cacheWrite5m,
      cacheWrite1h,
      webSearchRequests,
      inputFast,
      outputFast,
      calls,
    },
  };
}

/**
 * Finds the text of the first qualifying `user` prompt inside a single agent's own raw transcript
 * (`subagentLogsMap`'s per-agent log array). Workflow-spawned agents have no `Task`/`Agent`
 * tool_use in the ROOT session's transcript (they're launched by the harness, not by a tool call),
 * so `extractAgentActivations`/`buildSubAgentTree`'s `Agent` tool_use → prompt matching can never
 * find a prompt for them — this instead reads the prompt straight out of the agent's own log, the
 * same way `extractSubagentStats` reads tokens/model from it.
 */
export function firstUserPromptText(logs: Record<string, unknown>[]): string {
  for (const rec of logs) {
    if (rec['type'] !== 'user') continue;
    if (rec['isMeta'] === true) continue;
    const toolUseResult = rec['toolUseResult'] as
      | { agentId?: string }
      | undefined;
    if (toolUseResult?.agentId) continue; // sub-agent completion event, not a prompt
    const message = rec['message'] as { content?: unknown } | undefined;
    const content = message?.content;
    if (!content) continue;
    if (typeof content === 'string') {
      const trimmed = content.trimStart();
      if (trimmed.startsWith('<command-name>')) continue;
      if (trimmed.startsWith('<task-notification>')) continue;
      return content;
    }
    if (Array.isArray(content)) {
      const textParts = content
        .filter(
          (block): block is { type: string; text: string } =>
            (block as { type?: string }).type === 'text' &&
            typeof (block as { text?: unknown }).text === 'string',
        )
        .map((block) => block.text);
      if (textParts.length > 0) return textParts.join('\n\n');
    }
  }
  return '';
}

/**
 * Time span of a single agent's own raw transcript: `startMs` is the minimum and `endMs` the
 * maximum of every record's `timestamp` that is a string `Date.parse` accepts (not `NaN`). Records
 * without such a timestamp are ignored; when none qualify, both fields are absent.
 */
export function agentLogTimeSpan(logs: Record<string, unknown>[]): {
  startMs?: number;
  endMs?: number;
} {
  let startMs: number | undefined;
  let endMs: number | undefined;
  for (const rec of logs) {
    const ts = rec['timestamp'];
    if (typeof ts !== 'string') continue;
    const ms = Date.parse(ts);
    if (Number.isNaN(ms)) continue;
    if (startMs === undefined || ms < startMs) startMs = ms;
    if (endMs === undefined || ms > endMs) endMs = ms;
  }
  return {
    ...(startMs !== undefined ? { startMs } : {}),
    ...(endMs !== undefined ? { endMs } : {}),
  };
}

/**
 * Builds a `SubAgentNode[]` forest restricted to exactly the given `agentIds` (bare ids, no
 * "agent-" prefix) — used to render `WorkflowRun.agentSessionIds` in the Logs tab, where there is
 * no `agent_progress`/`Agent` tool_use tree to walk (see `firstUserPromptText` doc above).
 *
 * Roots are ids whose parent (per `agentParentMap`) is either absent or falls OUTSIDE the given
 * `agentIds` set — i.e. nesting is resolved only among the ids explicitly passed in, never
 * escaping to unrelated agents that happen to share a parent chain.
 *
 * Per-agent prompt comes from `firstUserPromptText` on that agent's own log
 * (`subagentLogsMap.get(agentId)`); tokens/model come from `extractSubagentStats` on the same log,
 * falling back to `subagentStats['agent-'+agentId]` (the `session_stats`-derived totals) when the
 * transcript itself carries no usage. An id with no entry in `subagentLogsMap` is skipped — it
 * cannot be rendered without a transcript to source a prompt from.
 *
 * Timing also comes from the agent's own log via `agentLogTimeSpan`: `startMs` is set when the
 * log has a parseable timestamp, and `durationMs = endMs − startMs` when both ends are known.
 *
 * Output order (roots and each node's `children`) stays the `agentIds` input order — this function
 * never sorts; chronological ordering and numbering live in `orderAgentRows`.
 */
export function buildAgentNodesForIds(
  agentIds: string[],
  agentParentMap: Map<string, string | null>,
  subagentLogsMap: Map<string, Record<string, unknown>[]>,
  subagentStats?: Record<string, SubagentStatEntry>,
  pricing?: ModelPricingMap,
  subagentMeta?: SubagentMetaMap,
): SubAgentNode[] {
  const idSet = new Set(agentIds);
  const nodeMap = new Map<string, SubAgentNode>();

  for (const agentId of agentIds) {
    if (nodeMap.has(agentId)) continue; // guard against duplicate ids in the input list
    const logs = subagentLogsMap.get(agentId);
    if (!logs) continue;

    const prompt = firstUserPromptText(logs);
    const { model, tokens: ownTokens } = extractSubagentStats(logs);
    const hasOwnTokens =
      ownTokens.input > 0 ||
      ownTokens.output > 0 ||
      ownTokens.cacheRead > 0 ||
      ownTokens.cacheWrite > 0;

    let tokens: TokenBreakdown | undefined = hasOwnTokens
      ? ownTokens
      : undefined;
    if (!tokens && subagentStats) {
      const fallback = subagentStats[`agent-${agentId}`];
      if (fallback) tokens = statsToTokenBreakdown(fallback);
    }

    // Aggregate tool calls + files touched across the agent's own full transcript (all its own
    // turns), so the Logs tab drill-down can show "tool calls and files touched" the same way it
    // does for the root session's own turns — a workflow agent has no `Task` tool_use of its own
    // to hang this off of, so it's sourced from the agent's own parsed session instead.
    const parsed = parseSessionLogs(logs, { isSubagent: true, pricing });
    // Every call of the agent's transcript (DD-1a), deduped by id — fork sub-agents repeat
    // their parent's ids. `toolCalls` / `files` / `skills` below stay derived per turn.
    const seenCallIds = new Set<string>();
    const allToolCalls = parsed.turns
      .flatMap((t) => t.allToolCalls)
      .filter((c) => {
        if (c.id === undefined) return true;
        if (seenCallIds.has(c.id)) return false;
        seenCallIds.add(c.id);
        return true;
      });
    const toolCalls = parsed.turns.flatMap((t) => t.toolCalls);
    const files = parsed.turns.flatMap((t) => t.files);
    // The same per-turn block already extracts these two; they were simply never carried
    // onto the node, which is why a workflow agent's skill loads were invisible in the Logs tab.
    const skills = parsed.turns.flatMap((t) => t.skills);
    const rulesInjected = parsed.turns.flatMap((t) => t.rulesInjected);
    const { startMs, endMs } = agentLogTimeSpan(logs);
    const otelCostUsd = subagentOtelCost(subagentStats, agentId);

    nodeMap.set(agentId, {
      agentId,
      prompt,
      ...(model !== null ? { model } : {}),
      ...(tokens !== undefined ? { tokens } : {}),
      ...(otelCostUsd !== null ? { otelCostUsd } : {}),
      ...(startMs !== undefined ? { startMs } : {}),
      ...(startMs !== undefined && endMs !== undefined
        ? { durationMs: endMs - startMs }
        : {}),
      ...(allToolCalls.length > 0 ? { allToolCalls } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...(files.length > 0 ? { files } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(rulesInjected.length > 0 ? { rulesInjected } : {}),
      ...subagentMetaFields(subagentMeta, agentId),
      children: [],
    });
  }

  const roots: SubAgentNode[] = [];
  for (const agentId of agentIds) {
    const node = nodeMap.get(agentId);
    if (!node) continue;
    const parentId = agentParentMap.get(agentId);
    const parentNode =
      parentId && idSet.has(parentId) ? nodeMap.get(parentId) : undefined;
    if (parentNode) {
      parentNode.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

/**
 * Finds every direct child agentId spawned (via an "Agent" tool_use) within a single sub-agent's
 * own raw event array. Mirrors the tool_use-id / toolUseResult.agentId matching that
 * extractAgentActivations uses for the root session's own turns, but scans the WHOLE log with no
 * per-turn uuid scoping — a sub-agent's own transcript is one continuous execution, not split
 * into turns.
 *
 * This is the mechanism that actually works on real persisted data: confirmed during the sub-agent nesting
 * investigation that a real sub-agent's own saved .jsonl contains `assistant` events with "Agent"
 * tool_use blocks and `user` events with matching `toolUseResult.agentId` completions, but ZERO
 * `type: "progress"` (`agent_progress`) entries — those streaming events are not reliably
 * persisted into a sub-agent's own transcript file, so `buildSubAgentTree`'s agent_progress-based
 * tree cannot discover nesting beyond what the root's own transcript happens to show.
 */
function findDirectChildAgentIds(logs: Record<string, unknown>[]): string[] {
  const agentToolUseIds = new Set<string>();
  for (const rec of logs) {
    if (rec['type'] !== 'assistant') continue;
    const content = (rec['message'] as { content?: unknown } | undefined)
      ?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      const b = block as { type?: string; name?: string; id?: string };
      if (
        b.type === 'tool_use' &&
        b.name &&
        toolSection(b.name) === 'agent' &&
        b.id
      ) {
        agentToolUseIds.add(b.id);
      }
    }
  }
  if (agentToolUseIds.size === 0) return [];

  const childIds: string[] = [];
  for (const rec of logs) {
    if (rec['type'] !== 'user') continue;
    const toolUseResult = rec['toolUseResult'] as
      | { agentId?: string }
      | undefined;
    if (!toolUseResult?.agentId) continue;
    const content = (rec['message'] as { content?: unknown } | undefined)
      ?.content;
    if (!Array.isArray(content)) continue;
    const matched = content.some((block) => {
      const b = block as { type?: string; tool_use_id?: string };
      return (
        b.type === 'tool_result' &&
        !!b.tool_use_id &&
        agentToolUseIds.has(b.tool_use_id)
      );
    });
    if (matched) childIds.push(toolUseResult.agentId);
  }
  return childIds;
}

/**
 * Recursively collects every descendant agentId of the given root agentId (NOT including the
 * root itself), by walking each agent's own transcript (from `subagentLogs`) for further "Agent"
 * tool_use + completion pairs.
 *
 * LIMITATION (found via manual Playwright verification against real historical data): this only
 * finds descendants whose completion event (`toolUseResult.agentId`) was actually written back
 * into the PARENT's own transcript. For a background-launched agent (Claude Code's default),
 * that completion can arrive asynchronously; if the parent's own session/turn already ended by
 * the time a grandchild finishes, the parent's transcript never receives it — real data showed a
 * parent agent with 8 real "Agent" tool_use calls but ZERO matching completions in its own log.
 * This function is therefore kept only as a defensive secondary source (unioned in
 * `PromptTurnItem`); the authoritative source is `collectDescendantAgentIdsFromParentMap` below,
 * which uses the DB's `sessions.parent_session_id` (via the `/logs` endpoint's per-subagent
 * `parentSessionId` field) instead of trying to reconstruct linkage from transcript content.
 */
export function collectDescendantAgentIds(
  rootAgentId: string,
  subagentLogs: Map<string, Record<string, unknown>[]>,
): string[] {
  const visited = new Set<string>([rootAgentId]);
  const queue: string[] = [rootAgentId];
  const descendants: string[] = [];

  while (queue.length > 0) {
    const agentId = queue.shift()!;
    const ownLog = subagentLogs.get(agentId);
    if (!ownLog) continue;
    for (const childId of findDirectChildAgentIds(ownLog)) {
      if (visited.has(childId)) continue;
      visited.add(childId);
      descendants.push(childId);
      queue.push(childId);
    }
  }

  return descendants;
}

/** Minimal shape needed from a fetched sub-agent entry to build the parent map below. */
export interface SubagentParentSource {
  sessionId: string;
  parentSessionId: string | null;
}

/** Strips a leading "agent-" prefix if present, otherwise returns the id unchanged. */
export function stripAgentPrefix(id: string): string {
  return id.startsWith('agent-') ? id.slice('agent-'.length) : id;
}

/**
 * Builds the authoritative `agentId -> parentAgentId` map from the server's per-subagent
 * `parentSessionId` field (`sessions.parent_session_id`), stripping any "agent-" prefix from
 * both sides so keys/values match `subagentLogsMap`/`turn.agentActivations[].agentId` keying.
 * `parentSessionId` is `null` for a depth-1 agent (or one whose parent row predates parent
 * linkage). Shared by every call site that previously duplicated this inline (SessionLogView,
 * useRepositoryData, CallTreeView).
 */
export function buildAgentParentMap(
  subagents: SubagentParentSource[],
): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const sa of subagents) {
    map.set(
      stripAgentPrefix(sa.sessionId),
      sa.parentSessionId != null ? stripAgentPrefix(sa.parentSessionId) : null,
    );
  }
  return map;
}

/**
 * Per-agent labels from the agent's `.meta.json` (via the hook and the server), keyed by agentId
 * without the "agent-" prefix. A field the server did not send (old server) is `null`.
 */
export type SubagentMetaMap = Map<
  string,
  { agentDescription: string | null; workflowPhase: string | null }
>;

/** Builds the `SubagentMetaMap` from the server's per-subagent `agentDescription` / `workflowPhase`. */
export function buildSubagentMeta(
  subagents: {
    sessionId: string;
    agentDescription?: string | null;
    workflowPhase?: string | null;
  }[],
): SubagentMetaMap {
  const map: SubagentMetaMap = new Map();
  for (const sa of subagents) {
    map.set(stripAgentPrefix(sa.sessionId), {
      agentDescription: sa.agentDescription ?? null,
      workflowPhase: sa.workflowPhase ?? null,
    });
  }
  return map;
}

/** The non-null meta fields of one agent, ready to spread into a `SubAgentNode`. */
function subagentMetaFields(
  subagentMeta: SubagentMetaMap | undefined,
  agentId: string,
): Pick<SubAgentNode, 'agentDescription' | 'workflowPhase'> {
  const meta = subagentMeta?.get(agentId);
  if (!meta) return {};
  return {
    ...(meta.agentDescription != null
      ? { agentDescription: meta.agentDescription }
      : {}),
    ...(meta.workflowPhase != null
      ? { workflowPhase: meta.workflowPhase }
      : {}),
  };
}

/** Inverts an `agentId -> parentAgentId` map into `parentAgentId -> childAgentId[]`. */
export function buildChildrenByParentMap(
  agentParentMap: Map<string, string | null>,
): Map<string, string[]> {
  const childrenByParent = new Map<string, string[]>();
  for (const [childId, parentId] of agentParentMap) {
    if (!parentId) continue;
    const siblings = childrenByParent.get(parentId);
    if (siblings) siblings.push(childId);
    else childrenByParent.set(parentId, [childId]);
  }
  return childrenByParent;
}

/**
 * Authoritative descendant lookup: given `agentId -> parentAgentId` (both with any "agent-"
 * prefix already stripped, matching `subagentLogsMap`'s keying), returns every descendant of
 * `rootAgentId` at any depth. Built from `sessions.parent_session_id` via the server (the same
 * recursive-descendant source of truth the API's own cost totals use), so — unlike
 * `collectDescendantAgentIds` — this does not depend on transcript content and is correct even
 * when a nested agent's completion was never written back into its parent's own transcript.
 */
export function collectDescendantAgentIdsFromParentMap(
  rootAgentId: string,
  agentParentMap: Map<string, string | null>,
): string[] {
  const childrenByParent = buildChildrenByParentMap(agentParentMap);

  const visited = new Set<string>([rootAgentId]);
  const queue: string[] = [rootAgentId];
  const descendants: string[] = [];

  while (queue.length > 0) {
    const agentId = queue.shift()!;
    for (const childId of childrenByParent.get(agentId) ?? []) {
      if (visited.has(childId)) continue;
      visited.add(childId);
      descendants.push(childId);
      queue.push(childId);
    }
  }

  return descendants;
}

/**
 * DFS collection of every agentId in a `SubAgentNode` subtree (the node itself plus all
 * descendants), across the whole forest under `nodes`. Only used as one of the descendant
 * sources unioned by `computeTurnDirectAgentCost` below — a defensive fallback alongside the
 * DB-authoritative and transcript-walk sources.
 */
function collectSubtreeAgentIdsFrom(
  nodes: SubAgentNode[],
  agentId: string,
): string[] {
  for (const node of nodes) {
    if (node.agentId === agentId) {
      const ids: string[] = [];
      const walk = (n: SubAgentNode): void => {
        ids.push(n.agentId);
        for (const child of n.children) walk(child);
      };
      walk(node);
      return ids;
    }
    const found = collectSubtreeAgentIdsFrom(node.children, agentId);
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * Total cost of every directly-activated agent in `turn` (its own `agentActivations` — bare
 * `Agent`-tool calls, NOT Workflow-spawned agents), including nested descendants at any depth
 * (orchestrator -> chunk-agent -> research-agent). Three descendant sources are unioned, in order
 * of decreasing reliability: the DB-authoritative `agentParentMap`, a transcript walk
 * (`collectDescendantAgentIds`), and `turn.subAgents` (from `agent_progress` events).
 *
 * Shared by `PromptTurnItem`'s displayed "+subagent" addend and by `SessionLogView`'s
 * `costPerToken` estimate: the latter must subtract this same total from the session's overall
 * sub-agent spend before deriving a per-workflow-token rate — otherwise a directly-activated
 * agent's cost leaks into the workflow-rate numerator while its tokens are absent from the
 * (workflow-only) denominator, inflating the rate.
 */
export function computeTurnDirectAgentCost(
  turn: PromptTurn,
  subagentLogsMap: Map<string, Record<string, unknown>[]> | undefined,
  agentParentMap: Map<string, string | null> | undefined,
  pricing: ModelPricingMap | undefined,
  subagentStats?: Record<string, SubagentStatEntry>,
): number | null {
  if (!turn.agentActivations.length || !pricing) return null;
  if (!subagentLogsMap && !subagentStats) return null;
  let total = 0;
  const counted = new Set<string>();
  for (const activation of turn.agentActivations) {
    const ids = new Set<string>([
      activation.agentId,
      ...(agentParentMap
        ? collectDescendantAgentIdsFromParentMap(
            activation.agentId,
            agentParentMap,
          )
        : []),
      ...(subagentLogsMap
        ? collectDescendantAgentIds(activation.agentId, subagentLogsMap)
        : []),
      ...collectSubtreeAgentIdsFrom(turn.subAgents, activation.agentId),
    ]);
    for (const id of ids) {
      if (counted.has(id)) continue; // don't double-count an id shared across activations
      counted.add(id);
      const subLogs = subagentLogsMap?.get(id);
      if (subLogs) {
        const { model, tokens } = extractSubagentStats(subLogs);
        const entry = model ? pricing[model] : undefined;
        if (entry) total += computeCost(tokens, entry);
        continue;
      }
      // Part not loaded (DD-32): price the agent from its session_stats totals.
      const stats = subagentStats?.[`agent-${id}`] ?? subagentStats?.[id];
      const entry = stats?.model ? pricing[stats.model] : undefined;
      if (stats && entry)
        total += computeCost(statsToTokenBreakdown(stats), entry);
    }
  }
  return total > 0 ? total : null;
}

/**
 * Per-token rate for pricing workflow-spawned agent tokens — the source of a turn's displayed
 * "+~$X" workflow addend (`PromptTurnItem.tsx`) and the Summary tab's per-prompt cost table
 * (`session-summary-derive.ts`). Extracted from `SessionLogView.tsx` so both
 * consumers price a workflow token identically instead of drifting.
 *
 * Prefers the DB-accurate rate: the session's server-computed sub-agent spend
 * (`costBreakdown.subagentCost`, D2.3), net of the exactly-priced direct-agent activations
 * (`computeTurnDirectAgentCost`, subtracted here so it cannot double-count into this
 * workflow-only rate's numerator while its tokens are absent from the denominator), divided by
 * the session's total workflow tokens. This is more accurate than assuming a workflow token
 * costs the same as a main-thread token — workflow/sub-agents often run a different cache/token
 * mix. Falls back to the main-session average rate when workflow agents haven't been uploaded to
 * the DB yet (no `sessionSubagentCost`) or the DB-accurate numerator isn't positive.
 */
export function computeWorkflowCostPerToken(
  parsedLogs: ParsedSession,
  pricing: ModelPricingMap | undefined,
  sessionSubagentCost: number | null | undefined,
  subagentLogsMap: Map<string, Record<string, unknown>[]> | undefined,
  agentParentMap: Map<string, string | null> | undefined,
  subagentStats?: Record<string, SubagentStatEntry>,
): number | null {
  const model = parsedLogs.summary.model;
  if (!model || !pricing?.[model]) return null;
  const mainCost = computeCost(
    parsedLogs.summary.tokenBreakdown,
    pricing[model],
  );

  // DB-accurate path: distribute actual sub-agent cost across workflow tokens.
  if (sessionSubagentCost != null) {
    const directAgentCost = parsedLogs.turns.reduce(
      (sum, t) =>
        sum +
        (computeTurnDirectAgentCost(
          t,
          subagentLogsMap,
          agentParentMap,
          pricing,
          subagentStats,
        ) ?? 0),
      0,
    );
    const subAgentCost = sessionSubagentCost - directAgentCost;
    const totalWorkflowTokens = parsedLogs.turns.reduce(
      (sum, t) =>
        sum +
        (t.workflows?.reduce((s, wf) => s + (wf.subagentTokens ?? 0), 0) ?? 0),
      0,
    );
    if (subAgentCost > 0.001 && totalWorkflowTokens > 0) {
      return subAgentCost / totalWorkflowTokens;
    }
  }

  // Fallback: main session average (skewed by cache mix, less accurate).
  const mainTokens = parsedLogs.summary.totalTokens;
  return mainTokens > 0 ? mainCost / mainTokens : null;
}

// Main exported function
// ---------------------------------------------------------------------------

export interface SubagentStatEntry {
  /** The sub-agent's model (`session_stats`); prices an agent whose part is not loaded. */
  model?: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /**
   * TTL split of `cacheWriteTokens`; absent from servers before
   * 2026-11-23-session-logs-streaming (see `statsToTokenBreakdown`).
   */
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
  /**
   * Web-search / fast-mode cost inputs, optional here even though the current server always sends them
   * (`SubagentStats` in `viewer/api.ts`): the folds below treat an absent value as 0, so a
   * client running against an older server keeps working instead of producing `NaN` costs.
   * `*Fast` are subsets of `inputTokens` / `outputTokens`, not additional tokens.
   */
  webSearchRequests?: number;
  inputTokensFast?: number;
  outputTokensFast?: number;
  /** Server-chosen OTEL cost of this sub-agent (FR-6); see `SubagentStats.otelCostUsd`. */
  otelCostUsd?: number | null;
}

/**
 * A sub-agent's `session_stats` totals as a `TokenBreakdown` (impl-plan DD-32). The TTL split
 * comes from the entry when the server sends it; an older server sends none, so the whole
 * cache write goes to the 5m bucket (`cacheWrite5m + cacheWrite1h === cacheWrite` either way).
 * Web-search / fast-mode figures absent from an older server count as 0.
 */
export function statsToTokenBreakdown(
  entry: SubagentStatEntry,
): TokenBreakdown {
  return {
    input: entry.inputTokens,
    output: entry.outputTokens,
    cacheRead: entry.cacheReadTokens,
    cacheWrite: entry.cacheWriteTokens,
    cacheWrite5m: entry.cacheWrite5mTokens ?? entry.cacheWriteTokens,
    cacheWrite1h: entry.cacheWrite1hTokens ?? 0,
    webSearchRequests: entry.webSearchRequests ?? 0,
    inputFast: entry.inputTokensFast ?? 0,
    outputFast: entry.outputTokensFast ?? 0,
  };
}

/**
 * The server-chosen OTEL cost of a sub-agent (FR-6, DD-14): looked up under
 * `'agent-' + agentId` (its `sessions.session_id`), falling back to the bare `agentId`.
 * Returns `null` when there is no entry or the server did not choose OTEL for it.
 */
export function subagentOtelCost(
  subagentStats: Record<string, SubagentStatEntry> | undefined,
  agentId: string,
): number | null {
  if (!subagentStats) return null;
  const entry = subagentStats[`agent-${agentId}`] ?? subagentStats[agentId];
  return entry?.otelCostUsd ?? null;
}

export function parseSessionLogs(
  raw: Record<string, unknown>[],
  options?: {
    isSubagent?: boolean;
    repoRoot?: string;
    repoConfig?: RepoConfig | null;
    /** Token totals from session_stats for child sessions, keyed by sessionId (e.g. "agent-abc123"). */
    subagentStats?: Record<string, SubagentStatEntry>;
    /** Workflow runs from the server, keyed by toolUseId for attachment to turns. */
    workflows?: WorkflowRun[];
    /**
     * Each fetched sub-agent's own raw event array, keyed by agentId (no "agent-" prefix).
     * A sub-agent can itself spawn further sub-agents (3+ levels of nesting); the spawning
     * `Agent` tool_use and the resulting `agent_progress` events for such a grandchild live
     * only inside its direct parent's own transcript, never in the root session's. Passing
     * every fetched sub-agent's log here lets the per-turn `agent_progress` collection below
     * pull in those cross-transcript events, so `buildSubAgentTree`'s existing
     * `parentToolUseID`/`parentUuid` matching can link nesting at any depth instead of only
     * ever seeing the root's own (depth-1) sub-agent activity.
     */
    subagentLogs?: Map<string, Record<string, unknown>[]>;
    /** Model pricing map, used to resolve the session's per-model chars-per-token ratio. */
    pricing?: ModelPricingMap;
    /**
     * The root session's bound harness snapshot (DD-12), server-loaded and passed straight
     * through from `SessionLogsData.harnessSnapshot`. `undefined`/`null` means no bound snapshot
     * (old hook, or a session that never bound one) — System Context then builds nothing from it
     * (DD-13, DD-17). Never supplied for a sub-agent's own log (a snapshot is a root-session-only
     * concept).
     */
    harnessSnapshot?: HarnessSnapshot | null;
    /**
     * Per-agent `.meta.json` labels from the server (`buildSubagentMeta`), copied onto the
     * sub-agent nodes this parse builds. Absent = no labels (old server, or a sub-agent's own log).
     */
    subagentMeta?: SubagentMetaMap;
    /**
     * Bare agent ids of every sub-agent part the manifest lists, loaded or not (impl-plan DD-31).
     * When given, it decides which agents are priced from their own transcript, so root totals do
     * not shift as sub-agent parts arrive. Absent = decided from `subagentLogs`.
     */
    knownSubagentIds?: ReadonlySet<string>;
  },
): ParsedSession {
  const isSubagent = options?.isSubagent ?? false;
  const repoRoot = options?.repoRoot ?? '';
  const repoConfig = options?.repoConfig ?? null;
  const subagentStats = options?.subagentStats;
  const subagentMeta = options?.subagentMeta;
  const workflowsOption = options?.workflows;
  const subagentLogsOption = options?.subagentLogs;
  const pricedAgentIds: PricedAgentIds | undefined =
    options?.knownSubagentIds ?? subagentLogsOption;
  const pricingOption = options?.pricing;
  const harnessSnapshot = options?.harnessSnapshot ?? null;

  let skillDefinitionsMap: Map<string, SkillDefinition> | undefined;

  // 1. Filter and cast events
  const events = raw
    .map((entry) => coerceToObject(entry))
    .filter(
      (e): e is Record<string, unknown> => e !== null,
    ) as unknown as TelemetryEvent[];

  // 2. Build indexes
  const eventIndex = buildEventIndex(events);
  const parentChildMap = buildParentChildMap(events);
  // tool_use_id → result, one pass over the log (DD-2)
  const resultIndex = buildToolResultIndex(events);

  // 3. Assign 1-based global index to ALL type=user events
  let userEventCounter = 0;
  const userEventIndexMap = new Map<TelemetryEvent, number>();
  for (const e of events) {
    if (e.type === 'user') {
      userEventCounter++;
      userEventIndexMap.set(e, userEventCounter);
    }
  }

  // 4. Identify qualifying user events
  const qualifyingEvents = events.filter((e) =>
    isQualifyingUserEvent(e, isSubagent),
  ) as UserEvent[];

  // Build completion map: agentId -> UserEvent (for sub-agent completions)
  const completionMap = new Map<string, UserEvent>();
  for (const e of events) {
    if (e.type === 'user') {
      const ue = e as UserEvent;
      if (ue.toolUseResult?.agentId) {
        completionMap.set(ue.toolUseResult.agentId, ue);
      }
    }
  }

  // Cross-transcript sub-agent progress events (see the `subagentLogs` option doc above).
  // Each sub-agent's own log array is parsed once and its `agent_progress` events are indexed
  // by the OWNING agent's id (i.e. whose transcript they were found in), so the per-turn
  // collection below can transitively pull in exactly the ones reachable from that turn's
  // directly-known sub-agents — never events belonging to an unrelated turn's agent tree.
  const nestedProgressByOwner = new Map<string, ProgressAgentEvent[]>();
  // Permission events no call could be joined to (DD-22), across this log and every
  // sub-agent log passed in; diagnostics only.
  let unattributedPermissionEvents = 0;
  if (subagentLogsOption) {
    for (const [ownerAgentId, subRaw] of subagentLogsOption) {
      const subEvents = subRaw
        .map((entry) => coerceToObject(entry))
        .filter(
          (e): e is Record<string, unknown> => e !== null,
        ) as unknown as TelemetryEvent[];

      for (const e of subEvents) {
        if (e.uuid && !eventIndex.has(e.uuid)) {
          eventIndex.set(e.uuid, e);
        }
        if (e.type === 'user') {
          const ue = e as UserEvent;
          if (
            ue.toolUseResult?.agentId &&
            !completionMap.has(ue.toolUseResult.agentId)
          ) {
            completionMap.set(ue.toolUseResult.agentId, ue);
          }
        }
      }

      const progressInThisLog = subEvents.filter(
        (e): e is ProgressAgentEvent =>
          e.type === 'progress' &&
          (e as ProgressAgentEvent).data?.type === 'agent_progress',
      );
      if (progressInThisLog.length > 0) {
        nestedProgressByOwner.set(ownerAgentId, progressInThisLog);
      }

      unattributedPermissionEvents += attributeLogPermissions(subEvents);
    }
  }

  // Model: first non-empty model string from any assistant event. Resolved here (ahead of the
  // turn-building loop below) so estTokens calcs throughout can use the session's own
  // chars-per-token ratio instead of always falling back to BYTES_PER_TOKEN.
  let sessionModel: string | undefined;
  for (const e of events) {
    if (e.type === 'assistant') {
      const ae = e as AssistantEvent;
      if (ae.message?.model) {
        sessionModel = ae.message.model.replace(/-\d{8}$/, '');
        break;
      }
    }
  }
  const charsPerToken = resolveCharsPerToken(pricingOption, sessionModel);

  // 5. Build turns
  const turns: PromptTurn[] = [];
  // The events of each turn (0-based position in turns[]) for workflow matching
  const eventsByTurnIndex: TelemetryEvent[][] = [];
  const uuidPositions = buildUuidPositions(events);

  // Bare (no "agent-" prefix) agentIds that are confirmed workflow members via
  // `workflows[].agentSessionIds` — used below to restrict the session_stats fallback fold to
  // true workflow-spawned agents only, not any agent whose inline toolUseResult.usage is null.
  const workflowAgentIds = new Set(
    workflowsOption?.flatMap((wf) =>
      wf.agentSessionIds.map(stripAgentPrefix),
    ) ?? [],
  );

  // Set of all qualifying user event UUIDs — used to stop BFS at turn boundaries
  const allQualifyingUuids = new Set(
    qualifyingEvents.filter((e) => e.uuid).map((e) => e.uuid!),
  );

  // Broader set of all turn-boundary user event UUIDs (includes <command-name> events that
  // don't qualify as prompts but still end a turn; <task-notification> is not one) — used
  // only to bound the workTimeMs BFS.
  const allTurnBoundaryUuids = new Set(
    events
      .filter((e) => isTurnBoundaryUserEvent(e, isSubagent))
      .filter((e) => e.uuid)
      .map((e) => e.uuid!),
  );

  // Lead effort streams: a `/clear` starts a new one (its level is fixed again at that point).
  // A sub-agent's own log is one stream.
  const effortStreamOf = new Map<TelemetryEvent, number>();
  if (!isSubagent) {
    let stream = 0;
    for (const e of events) {
      if (e.type !== 'user' || e.isSidechain === true) continue;
      const content = (e as UserEvent).message?.content;
      if (
        typeof content === 'string' &&
        content.trimStart().startsWith('<command-name>/clear</command-name>')
      ) {
        stream++;
      }
      effortStreamOf.set(e, stream);
    }
  }

  for (const userEvent of qualifyingEvents) {
    const index = userEventIndexMap.get(userEvent) ?? 0;
    const effortStream = isSubagent
      ? null
      : (effortStreamOf.get(userEvent) ?? 0);

    if (!userEvent.uuid) {
      // No uuid: turn with empty metrics
      eventsByTurnIndex.push([]);
      turns.push({
        index,
        userEvent,
        workTimeMs: null,
        tokenBreakdown: null,
        ownTokenBreakdown: null,
        contextTokens: null,
        contextTokensStart: null,
        assistantSteps: [],
        skills: [],
        files: [],
        images: [],
        subAgents: [],
        agentActivations: [],
        allToolCalls: [],
        toolCalls: [],
        rulesInjected: [],
        linesChanged: 0,
        effortMix: [],
        effortStream,
      });
      continue;
    }

    // Stop traversal at other qualifying user events to keep tokens per-turn
    const uuidSet = collectTurnUuids(
      userEvent.uuid,
      parentChildMap,
      allQualifyingUuids,
    );
    // Everything below reads only this turn's events. Never walk the whole log per prompt: the
    // cost becomes prompts × lines, tens of seconds on a session of hundreds of MB.
    const turnEvents = eventsOfUuids(events, uuidPositions, uuidSet);

    // Separate, tighter-bounded uuid set for workTimeMs only: stops at ANY turn-boundary
    // event (including <command-name>), not just qualifying prompts. The work a
    // <task-notification> wakes the main thread for stays in the turn (Enter → final stop).
    // Tokens, context, tool calls, and files below still use the wider `uuidSet`, which
    // contains this one: every qualifying prompt is a turn boundary too.
    const workTimeUuidSet = collectTurnUuids(
      userEvent.uuid,
      parentChildMap,
      allTurnBoundaryUuids,
    );

    // Work time: last assistant timestamp in uuid BFS set minus user event timestamp
    let workTimeMs: number | null = null;
    const userTs =
      typeof userEvent.timestamp === 'string'
        ? Date.parse(userEvent.timestamp)
        : NaN;
    if (!isNaN(userTs)) {
      let lastAssistantTs: number | null = null;
      for (const e of turnEvents) {
        if (e.type !== 'assistant') continue;
        if (!e.uuid || !workTimeUuidSet.has(e.uuid)) continue;
        const ts =
          typeof e.timestamp === 'string' ? Date.parse(e.timestamp) : NaN;
        if (
          !isNaN(ts) &&
          ts > userTs &&
          (lastAssistantTs === null || ts > lastAssistantTs)
        ) {
          lastAssistantTs = ts;
        }
      }
      if (lastAssistantTs !== null) workTimeMs = lastAssistantTs - userTs;
    }

    // Context tokens: derive start/end from first/last assistant event usage
    let firstAssistantUsage: TokenUsage | undefined;
    let lastAssistantUsage: TokenUsage | undefined;

    for (const e of turnEvents) {
      if (e.type !== 'assistant' || !e.uuid || !uuidSet.has(e.uuid)) continue;
      const ae = e as AssistantEvent;
      if (!ae.message?.usage) continue;
      if (!firstAssistantUsage) firstAssistantUsage = ae.message.usage;
      lastAssistantUsage = ae.message.usage;
    }

    const contextTokensStart = sumCtxTokens(firstAssistantUsage);
    let contextTokens = sumCtxTokens(lastAssistantUsage);

    // compact_boundary is authoritative if present — keep as override
    for (const e of turnEvents) {
      if (!e.uuid || !uuidSet.has(e.uuid)) continue;
      if (e.type === 'system') {
        const preTokens = compactPreTokens(e as SystemCompactBoundaryEvent);
        if (preTokens !== undefined) {
          contextTokens = preTokens;
          break;
        }
      }
    }

    // Assistant steps: collect per-LLM-call context sizes in chronological order
    const assistantSteps: AssistantStep[] = [];
    for (const e of turnEvents) {
      if (e.type !== 'assistant' || !e.uuid || !uuidSet.has(e.uuid)) continue;
      const ae = e as AssistantEvent;
      if (!ae.message?.usage) continue;
      const ctx = sumCtxTokens(ae.message.usage);
      if (ctx === null) continue;
      const content = ae.message.content ?? [];
      const textParts = content
        .filter((b) => b.type === 'text' && b.text)
        .map((b) => b.text!)
        .join('\n')
        .trim();
      // Named tool_use blocks only, so the parallel arrays below stay aligned (DD-5).
      const toolBlocks = content.flatMap((b) =>
        b.type === 'tool_use' && b.name ? [{ ...b, name: b.name }] : [],
      );
      const toolCallNames = toolBlocks.map((b) => b.name);
      const toolCallSummaries = toolBlocks.map((b) =>
        b.input ? summarizeToolCall(b.name, b.input) : '',
      );
      const toolCallInputs = toolBlocks.map((b) => b.input ?? {});
      const toolCallIds = toolBlocks.map((b) => b.id ?? '');
      const timestamp = typeof ae.timestamp === 'string' ? ae.timestamp : null;
      assistantSteps.push({
        contextTokens: ctx,
        text: textParts || null,
        stopReason: ae.message.stop_reason ?? null,
        toolCallNames,
        toolCallSummaries,
        toolCallInputs,
        toolCallIds,
        timestamp,
      });
    }

    // Merge consecutive steps that share the same contextTokens — they are fragments
    // of one streaming API response (thinking → text → tool_use emitted separately).
    const mergedSteps: typeof assistantSteps = [];
    for (const step of assistantSteps) {
      const prev = mergedSteps[mergedSteps.length - 1];
      if (prev && prev.contextTokens === step.contextTokens) {
        prev.text = prev.text ?? step.text;
        prev.stopReason = step.stopReason ?? prev.stopReason;
        prev.toolCallNames = [...prev.toolCallNames, ...step.toolCallNames];
        prev.toolCallSummaries = [
          ...prev.toolCallSummaries,
          ...step.toolCallSummaries,
        ];
        prev.toolCallInputs = [...prev.toolCallInputs, ...step.toolCallInputs];
        prev.toolCallIds = [...prev.toolCallIds, ...step.toolCallIds];
      } else {
        mergedSteps.push({ ...step });
      }
    }

    // Tokens — main session events
    let tokenBreakdown = sumTokenBreakdown(
      turnEvents,
      uuidSet,
      workflowAgentIds,
      pricedAgentIds,
    );

    // Tokens — this turn's OWN assistant events only (no sub-agent / workflow folds).
    // Drives the per-turn cache read ratio; see PromptTurn.ownTokenBreakdown.
    const ownTokenBreakdown = sumOwnAssistantTokenBreakdown(
      turnEvents,
      uuidSet,
    );

    // Add tokens from session_stats for agents confirmed as workflow members (i.e. their bare
    // agentId appears in some `workflows[].agentSessionIds`) where toolUseResult.usage is null.
    // This must NOT match every agent with null inline usage — a directly-activated (non-workflow)
    // agent's tokens are already reported separately under 'subagents', so folding them in here too
    // would double-count them into 'main'. sumTokenBreakdown already handles the case where usage
    // is present, so this is additive only, and only for true workflow agents.
    if (subagentStats) {
      for (const e of turnEvents) {
        if (!e.uuid || !uuidSet.has(e.uuid) || e.type !== 'user') continue;
        const ue = e as UserEvent;
        if (!ue.toolUseResult?.agentId || ue.toolUseResult.usage) continue;
        if (!workflowAgentIds.has(ue.toolUseResult.agentId)) continue;
        const stats = subagentStats[`agent-${ue.toolUseResult.agentId}`];
        if (!stats) continue;
        if (tokenBreakdown === null) {
          tokenBreakdown = {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            cacheWrite5m: 0,
            cacheWrite1h: 0,
            webSearchRequests: 0,
            inputFast: 0,
            outputFast: 0,
          };
        }
        // session_stats carries no per-call data, so the turn can no longer be priced per
        // call over a complete list — drop it and fall back to the aggregate path.
        delete tokenBreakdown.calls;
        const add = statsToTokenBreakdown(stats);
        tokenBreakdown.input += add.input;
        tokenBreakdown.output += add.output;
        tokenBreakdown.cacheRead += add.cacheRead;
        tokenBreakdown.cacheWrite += add.cacheWrite;
        tokenBreakdown.cacheWrite5m += add.cacheWrite5m;
        tokenBreakdown.cacheWrite1h += add.cacheWrite1h;
        tokenBreakdown.webSearchRequests += add.webSearchRequests;
        tokenBreakdown.inputFast += add.inputFast;
        tokenBreakdown.outputFast += add.outputFast;
      }
    }

    // Tool calls in this turn: every call (DD-1a), the sections derive from it
    const rawToolCalls = extractRawToolCalls(turnEvents, { uuidSet });
    const allToolCalls = buildAllToolCalls(rawToolCalls, resultIndex);
    const toolCalls = allToolCalls.filter((c) => c.section === 'tool');

    // Lines changed: count lines written by Edit/Write tool calls
    let linesChanged = 0;
    for (const call of rawToolCalls) {
      if (call.name === 'Edit') {
        const s = call.input.new_string as string | undefined;
        if (typeof s === 'string') linesChanged += s.split('\n').length;
      } else if (call.name === 'Write') {
        const s = call.input.content as string | undefined;
        if (typeof s === 'string') linesChanged += s.split('\n').length;
      } else if (call.name === 'MultiEdit') {
        const edits = call.input.edits;
        if (Array.isArray(edits)) {
          for (const edit of edits) {
            const s = (edit as Record<string, unknown> | null)?.['new_string'];
            if (typeof s === 'string') linesChanged += s.split('\n').length;
          }
        }
      }
    }

    // Skills
    const seenSkills = new Set<string>();
    const skills: SkillInvocation[] = [];
    for (const call of allToolCalls) {
      if (call.section !== 'skill') continue;
      const skillName = (call.input.skill as string) ?? '';
      const isDuplicate = seenSkills.has(skillName);
      seenSkills.add(skillName);
      const skillBytes =
        call.id !== undefined
          ? extractSkillContentBytes(
              call.id,
              resultIndex,
              parentChildMap,
              eventIndex,
            )
          : undefined;
      skills.push({
        name: skillName,
        isDuplicate,
        path: `.claude/skills/${skillName}`,
        ...(skillBytes !== undefined &&
          skillBytes > 0 && {
            bytes: skillBytes,
            estTokens: Math.round(skillBytes / charsPerToken),
          }),
        ...(call.id !== undefined && { toolUseId: call.id }),
        status: call.status,
      });
    }

    // Files
    const pathAccessCount = new Map<string, number>();
    const files: FileAccess[] = [];
    for (const call of allToolCalls) {
      if (call.section !== 'file') continue;
      const toolName = call.name;
      if (!isFileToolName(toolName)) continue;
      const path = extractFilePathFromToolCall(toolName, call.input);
      const accessCount = (pathAccessCount.get(path) ?? 0) + 1;
      pathAccessCount.set(path, accessCount);
      const category = resolveFileCategory(path, repoRoot, repoConfig);
      const result =
        call.id !== undefined ? resultIndex.get(call.id) : undefined;

      const fileAccess: FileAccess = {
        path,
        tool: toolName,
        accessCount,
        category,
        ...(call.id !== undefined && { toolUseId: call.id }),
        status: call.status,
      };

      if (call.status !== 'success') {
        // DD-21: the first line of the result, cut; never counted as file bytes.
        // Claude Code wraps tool errors in `<tool_use_error>…</tool_use_error>`; the tag is noise.
        const firstLine = (call.result ?? '')
          .replace(/<\/?tool_use_error>/g, '')
          .split('\n')[0]
          .trim();
        if (firstLine) {
          fileAccess.error = firstLine.slice(0, FILE_ERROR_MAX_CHARS);
        }
      }

      if (toolName === 'Glob') {
        fileAccess.globMatchCount = globMatchCount(result);
      } else if (toolName === 'Read' && call.status === 'success') {
        const bytes = result?.bytes;
        if (bytes !== undefined) {
          fileAccess.bytes = bytes;
          fileAccess.estTokens = Math.round(bytes / charsPerToken);
        }
      }

      files.push(fileAccess);
    }

    // Sub-agents: collect agent_progress events in turn uuid set
    // Exclude progress events whose parentUuid is absent from the event index
    const turnProgressEvents: ProgressAgentEvent[] = [];
    for (const e of turnEvents) {
      if (e.type !== 'progress') continue;
      const pe = e as ProgressAgentEvent;
      if (pe.data?.type !== 'agent_progress') continue;
      if (!pe.uuid || !uuidSet.has(pe.uuid)) continue;
      // Exclude if parentUuid is absent from the event index
      if (!pe.parentUuid || !eventIndex.has(pe.parentUuid)) continue;
      turnProgressEvents.push(pe);
    }

    // Transitively pull in cross-transcript progress events (grandchildren, etc.) reachable
    // from the sub-agents already known to belong to this turn. Starting the walk only from
    // agentIds discovered above keeps this strictly turn-scoped — an unrelated turn's agent
    // tree living in a different sub-agent transcript is never pulled in here.
    if (nestedProgressByOwner.size > 0) {
      const seenAgentIds = new Set(
        turnProgressEvents.map((pe) => pe.data.agentId),
      );
      const queue = [...seenAgentIds];
      const seenEvents = new Set(turnProgressEvents);
      while (queue.length > 0) {
        const ownerAgentId = queue.shift()!;
        const nested = nestedProgressByOwner.get(ownerAgentId);
        if (!nested) continue;
        for (const pe of nested) {
          if (seenEvents.has(pe)) continue;
          seenEvents.add(pe);
          turnProgressEvents.push(pe);
          if (!seenAgentIds.has(pe.data.agentId)) {
            seenAgentIds.add(pe.data.agentId);
            queue.push(pe.data.agentId);
          }
        }
      }
    }

    const subAgents = buildSubAgentTree(
      turnProgressEvents,
      completionMap,
      eventIndex,
      subagentStats,
      subagentMeta,
    );

    const agentActivations = extractAgentActivations(turnEvents, uuidSet);

    const rulesInjected = extractRulesInjected(
      turnEvents,
      uuidSet,
      charsPerToken,
    );

    const images = extractImagesInTurn(turnEvents, uuidSet, rawToolCalls);

    eventsByTurnIndex.push(turnEvents);
    turns.push({
      index,
      userEvent,
      workTimeMs,
      tokenBreakdown,
      ownTokenBreakdown,
      contextTokens,
      contextTokensStart,
      assistantSteps: mergedSteps,
      skills,
      files,
      images,
      subAgents,
      agentActivations,
      allToolCalls,
      toolCalls,
      rulesInjected,
      linesChanged,
      effortMix: effortMixOf(turnEvents, uuidSet),
      effortStream,
    });
  }

  // Post-turn: permission events → the calls they belong to, once for the whole log (DD-22).
  // The flags land on the shared ToolCallDetail objects, so every derived section sees them.
  unattributedPermissionEvents += attributeLogPermissions(
    events,
    turns.flatMap((t) => t.allToolCalls),
  );

  // Post-turn: attach WorkflowRun objects to turns by matching toolUseId.
  // Scan ALL assistant events (including those inside sub-agent invocations)
  // per turn to find which turn owns the Workflow call.
  if (workflowsOption && workflowsOption.length > 0) {
    const workflowByToolUseId = new Map<string, WorkflowRun>();
    for (const wf of workflowsOption) {
      workflowByToolUseId.set(wf.toolUseId, wf);
    }

    for (let i = 0; i < turns.length; i++) {
      const turn = turns[i];
      const matched: WorkflowRun[] = [];
      for (const e of eventsByTurnIndex[i]) {
        if (e.type !== 'assistant') continue;
        const ae = e as AssistantEvent;
        if (!ae.message?.content) continue;
        for (const block of ae.message.content) {
          if (
            block.type === 'tool_use' &&
            block.name === 'Workflow' &&
            block.id
          ) {
            const wf = workflowByToolUseId.get(block.id);
            if (wf) matched.push(wf);
          }
        }
      }
      if (matched.length > 0) {
        turn.workflows = matched;
      }
    }
  }

  // Post-turn: correlate artisyn SubagentStart events with AgentActivations, and keep
  // every agent's type by id — workflow and nested agents have no activation in this
  // transcript, but their SubagentStart lands in the main session's artisyn log.
  const agentTypes = new Map<string, string>();
  for (const e of events) {
    if (e.type !== 'artisyn') continue;
    const ae = e as {
      type: string;
      hook_event_name?: string;
      agent_id?: string;
      agent_type?: string;
      timestamp?: string;
    };
    if (ae.hook_event_name !== 'SubagentStart' || !ae.agent_id) continue;
    if (ae.agent_type)
      agentTypes.set(stripAgentPrefix(ae.agent_id), ae.agent_type);
    for (const turn of turns) {
      const act = turn.agentActivations.find((a) => a.agentId === ae.agent_id);
      if (act) {
        if (ae.agent_type) act.agentType = ae.agent_type;
        break;
      }
    }
  }

  // Detect StopFailure
  let hasStopFailure = false;
  for (const e of events) {
    if (e.type === 'artisyn') {
      const ae = e as { type: string; hook_event_name?: string };
      if (ae.hook_event_name === 'StopFailure') {
        hasStopFailure = true;
        break;
      }
    }
  }

  // 6. Compute summary
  // skillDefinitions (per-turn skill `definition`) is built from the hook-reported harness
  // snapshot (DD-1), loaded server-side and passed in as `options.harnessSnapshot`. With no
  // snapshot (old hook, or a session that never bound one — DD-17), it stays undefined.
  // `claudeMd` merges three sources — the snapshot's `systemContext`, the Claude
  // log `instructions` attachment and the per-turn `nested_memory` injections (on demand); the merge
  // runs after path normalisation below, so its key is the repo-relative path. No text is kept.
  const snapshotInstructionFiles: ClaudeMdFile[] =
    harnessSnapshot?.systemContext &&
    harnessSnapshot.systemContext.totalBytes > 0
      ? harnessSnapshot.systemContext.files.map((f) => ({
          path: f.path,
          bytes: f.bytes,
          role: classifyInstructionRole(f.path),
        }))
      : [];
  const logInstructionFiles = extractInstructionFiles(events);
  const onDemandInstructionFiles = rulesToInstructionFiles(
    turns.flatMap((t) => t.rulesInjected),
  );

  if (harnessSnapshot?.skills && harnessSnapshot.skills.length > 0) {
    const visible = harnessSnapshot.skills.filter(
      (s) => !s.name.startsWith(HIDDEN_SKILL_PREFIX),
    );
    if (visible.length > 0) {
      skillDefinitionsMap = new Map();
      for (const s of visible) {
        skillDefinitionsMap.set(s.name, {
          name: s.name,
          description: s.description ?? '',
          ...(s.argumentHint ? { argumentHint: s.argumentHint } : {}),
          body: s.body ?? '',
          path: s.path,
          bytes: s.bytes ?? 0,
          source: s.source,
          kind: s.kind,
          ...(s.plugin ? { plugin: s.plugin } : {}),
          ...(s.contentHash ? { contentHash: s.contentHash } : {}),
        });
      }
    }
  }

  // Token breakdown across all events (not scoped to turns)
  let sumInput = 0;
  let sumOutput = 0;
  let sumCacheRead = 0;
  let sumCacheWrite = 0;
  let sumCacheWrite5m = 0;
  let sumCacheWrite1h = 0;
  let sumWebSearchRequests = 0;
  let sumInputFast = 0;
  let sumOutputFast = 0;
  const sumCalls: CallTokens[] = [];
  // Same message.id dedup as sumTokenBreakdown() above — one API response can be split
  // across multiple transcript lines (one per content block); its usage is counted from
  // the LAST line, as a first line written mid-stream can carry a partial output_tokens.
  const lastSummaryUsageEvent = new Map<string, TelemetryEvent>();
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    const ae = e as AssistantEvent;
    if (!ae.message?.usage) continue;
    const dedupeKey = ae.message.id ?? e.uuid;
    if (dedupeKey) lastSummaryUsageEvent.set(dedupeKey, e);
  }

  for (const e of events) {
    if (e.type === 'assistant') {
      const ae = e as AssistantEvent;
      if (!ae.message?.usage) continue;
      const dedupeKey = ae.message.id ?? e.uuid;
      if (dedupeKey && lastSummaryUsageEvent.get(dedupeKey) !== e) continue;
      const u = ae.message.usage;
      const ttl = splitCacheWrite(u);
      const fast = splitFastTokens(u);
      sumInput += u.input_tokens ?? 0;
      sumOutput += u.output_tokens ?? 0;
      sumCacheRead += u.cache_read_input_tokens ?? 0;
      sumCacheWrite += u.cache_creation_input_tokens ?? 0;
      sumCacheWrite5m += ttl.write5m;
      sumCacheWrite1h += ttl.write1h;
      sumWebSearchRequests += webSearchRequestsOf(u);
      sumInputFast += fast.inputFast;
      sumOutputFast += fast.outputFast;
      sumCalls.push(callFromUsage(u));
    } else if (e.type === 'user') {
      const ue = e as UserEvent;
      if (!ue.toolUseResult?.agentId || !ue.toolUseResult.usage) continue;
      if (
        isAgentUsagePricedElsewhere(
          ue.toolUseResult.agentId,
          workflowAgentIds,
          pricedAgentIds,
        )
      )
        continue;
      const u = ue.toolUseResult.usage;
      const ttl = splitCacheWrite(u);
      const fast = splitFastTokens(u);
      sumInput += u.input_tokens ?? 0;
      sumOutput += u.output_tokens ?? 0;
      sumCacheRead += u.cache_read_input_tokens ?? 0;
      sumCacheWrite += u.cache_creation_input_tokens ?? 0;
      sumCacheWrite5m += ttl.write5m;
      sumCacheWrite1h += ttl.write1h;
      sumWebSearchRequests += webSearchRequestsOf(u);
      sumInputFast += fast.inputFast;
      sumOutputFast += fast.outputFast;
      sumCalls.push(callFromUsage(u));
    }
  }

  const tokenBreakdown: TokenBreakdown = {
    input: sumInput,
    output: sumOutput,
    cacheRead: sumCacheRead,
    cacheWrite: sumCacheWrite,
    cacheWrite5m: sumCacheWrite5m,
    cacheWrite1h: sumCacheWrite1h,
    webSearchRequests: sumWebSearchRequests,
    inputFast: sumInputFast,
    outputFast: sumOutputFast,
    calls: sumCalls,
  };
  const totalTokens = sumInput + sumOutput + sumCacheRead + sumCacheWrite;

  const totalWorkTimeMs = turns.reduce(
    (sum, t) => sum + (t.workTimeMs ?? 0),
    0,
  );

  // maxContextTokens: max preTokens across all compact_boundary events
  let maxContextTokens: number | null = null;
  for (const e of events) {
    if (e.type === 'system') {
      const val = compactPreTokens(e as SystemCompactBoundaryEvent);
      if (val !== undefined) {
        maxContextTokens =
          maxContextTokens === null ? val : Math.max(maxContextTokens, val);
      }
    }
  }

  // Fallback: derive maxContextTokens from turn-level end-of-turn context
  if (maxContextTokens === null) {
    for (const turn of turns) {
      if (turn.contextTokens !== null) {
        maxContextTokens =
          maxContextTokens === null
            ? turn.contextTokens
            : Math.max(maxContextTokens, turn.contextTokens);
      }
    }
  }

  // skillsUsed: distinct skill names from Skill tool calls in assistant events
  const skillNamesSet = new Set<string>();
  for (const turn of turns) {
    for (const skill of turn.skills) {
      skillNamesSet.add(skill.name);
    }
  }
  const skillsUsed = Array.from(skillNamesSet);

  // linesChanged: sum across all turns
  const linesChanged = turns.reduce((n, t) => n + t.linesChanged, 0);

  // imageStats: aggregate across all turns
  const imageStats: ImageStats = { count: 0, totalBytes: 0, estInputTokens: 0 };
  for (const turn of turns) {
    for (const img of turn.images) {
      imageStats.count++;
      imageStats.totalBytes += img.bytes;
      imageStats.estInputTokens += img.estInputTokens ?? 0;
    }
  }

  // fileStats: aggregate file access counts and bytes across all turns
  const fileStats: FileStats = {};
  for (const turn of turns) {
    for (const file of turn.files) {
      const cat = file.category;
      const existing: FileCategoryStats = fileStats[cat] ?? {
        files: 0,
        bytes: 0,
      };
      fileStats[cat] = {
        files: existing.files + 1,
        bytes: existing.bytes + (file.bytes ?? 0),
      };
    }
  }

  // deferredTools: collect tool names from deferred_tools_delta attachment events
  const deferredToolsSet = new Set<string>();
  for (const e of events) {
    if (e.type !== 'attachment') continue;
    const ae = e as {
      type: string;
      attachment?: {
        type?: string;
        addedNames?: string[];
        readdedNames?: string[];
        removedNames?: string[];
      };
    };
    if (ae.attachment?.type !== 'deferred_tools_delta') continue;
    for (const name of ae.attachment.addedNames ?? [])
      deferredToolsSet.add(name);
    for (const name of ae.attachment.readdedNames ?? [])
      deferredToolsSet.add(name);
    for (const name of ae.attachment.removedNames ?? [])
      deferredToolsSet.delete(name);
  }
  const deferredTools = Array.from(deferredToolsSet);

  // mcpCalls: count tool_use blocks in assistant messages whose name matches /^mcp__/
  const mcpCalls: Record<string, number> = {};
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    const ae = e as AssistantEvent;
    if (!ae.message?.content) continue;
    for (const block of ae.message.content) {
      if (block.type === 'tool_use' && block.name?.startsWith('mcp__')) {
        mcpCalls[block.name] = (mcpCalls[block.name] ?? 0) + 1;
      }
    }
  }

  // Post-process: resolve SkillInvocation.definition
  if (skillDefinitionsMap) {
    for (const turn of turns) {
      for (const skill of turn.skills) {
        const def = skillDefinitionsMap.get(skill.name);
        if (def) skill.definition = def;
      }
    }
  }

  const summary: SessionSummary = {
    promptCount: qualifyingEvents.length,
    totalTokens,
    tokenBreakdown,
    totalWorkTimeMs,
    maxContextTokens,
    skillsUsed,
    fileStats,
    linesChanged,
    imageStats,
    deferredTools,
    effortMix: treeEffortMix(turns, subagentLogsOption, subagentStats),
    ...(sessionModel !== undefined && { model: sessionModel }),
    ...(skillDefinitionsMap !== undefined && {
      skillDefinitions: skillDefinitionsMap,
    }),
  };

  // ---------------------------------------------------------------------------
  // Path normalisation: strip repoRoot prefix so every consumer receives
  // repo-root-relative paths, regardless of the machine they were captured on.
  // ---------------------------------------------------------------------------
  // Display-only repo root (DD-6): the effective root below, else the first main event's cwd.
  let displayRepoRoot = '';
  {
    const allAbsPaths: string[] = [];
    for (const turn of turns) {
      for (const f of turn.files) allAbsPaths.push(f.path);
      for (const r of turn.rulesInjected) if (r.path) allAbsPaths.push(r.path);
    }
    // `~/…` (User-type) paths are already display paths — never part of root detection.
    const instructionFiles = [
      ...snapshotInstructionFiles,
      ...logInstructionFiles,
      ...onDemandInstructionFiles,
    ];
    for (const f of instructionFiles) allAbsPaths.push(f.path);

    // Prefer caller-supplied repoRoot; otherwise auto-detect from the session data.
    const effectiveRoot =
      repoRoot ||
      (() => {
        const fwdPaths = allAbsPaths.map((p) => p.replace(/\\/g, '/'));

        // Primary: CLAUDE.md always lives at the repo root. The hook writes its
        // path as an absolute OS path, so the shortest matching path gives us the
        // repo root without ambiguity.
        const claudeMdPaths = fwdPaths.filter(
          (p) =>
            (/^[A-Za-z]:\//.test(p) || p.startsWith('/')) &&
            /\/(CLAUDE(?:\.local)?\.md)$/.test(p),
        );
        if (claudeMdPaths.length > 0) {
          const shortest = claudeMdPaths.reduce((a, b) =>
            a.length <= b.length ? a : b,
          );
          return shortest.replace(/\/(CLAUDE(?:\.local)?\.md)$/, '') + '/';
        }

        // Fallback: common prefix of absolute paths — but only when paths span
        // at least two distinct parent directories, otherwise the prefix collapses
        // to a single-file directory and strips too much.
        const absPaths = fwdPaths.filter(
          (p) => p && (/^[A-Za-z]:\//.test(p) || p.startsWith('/')),
        );
        if (absPaths.length === 0) return '';
        const uniqueDirs = new Set(
          absPaths.map((p) => p.replace(/\/[^/]+$/, '')),
        );
        if (uniqueDirs.size < 2) return '';

        const partsArr = absPaths.map((p) => p.split('/'));
        const minLen = Math.min(...partsArr.map((p) => p.length));
        let prefixParts: string[] = [];
        for (let i = 0; i < minLen - 1; i++) {
          if (partsArr.every((p) => p[i] === partsArr[0][i])) {
            prefixParts = partsArr[0].slice(0, i + 1);
          } else {
            break;
          }
        }
        return prefixParts.length > 0 ? prefixParts.join('/') + '/' : '';
      })();

    displayRepoRoot = toDisplayRoot(effectiveRoot);
    if (!displayRepoRoot) {
      const firstMainCwd = events.find(
        (e) => e.isSidechain !== true && typeof e.cwd === 'string' && e.cwd,
      )?.cwd;
      displayRepoRoot = toDisplayRoot(firstMainCwd ?? '');
    }

    // A sub-agent transcript often reads a single file and carries no CLAUDE.md path, so the
    // detection above finds nothing; it runs in its parent's cwd, so that cwd is the root.
    const subagentCwd = isSubagent
      ? toDisplayRoot(
          events.find((e) => typeof e.cwd === 'string' && e.cwd)?.cwd ?? '',
        )
      : '';
    // Trailing `/`, so a sibling `<root>2/…` never matches the prefix.
    const normRoot = effectiveRoot || (subagentCwd ? `${subagentCwd}/` : '');
    if (normRoot) {
      for (const turn of turns) {
        for (const f of turn.files) {
          f.path = normaliseClientPath(f.path, normRoot);
        }
        for (const r of turn.rulesInjected) {
          if (r.path && !r.path.startsWith('~/'))
            r.path = normaliseClientPath(r.path, normRoot);
        }
      }
      for (const f of instructionFiles) {
        if (!f.path.startsWith('~/'))
          f.path = normaliseClientPath(f.path, normRoot);
      }
    }
  }

  // Merge after normalisation (DD-3): snapshot first, then the log overwrites per path.
  {
    const files = mergeInstructionFiles([
      snapshotInstructionFiles,
      logInstructionFiles,
      onDemandInstructionFiles,
    ]);
    if (files.length > 0) {
      const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
      summary.claudeMd = {
        totalBytes,
        estTokens: Math.round(totalBytes / charsPerToken),
        files,
      };
    }
  }

  // compactBoundaries: collect from compact_boundary system events
  const compactBoundaries: CompactBoundary[] = [];
  for (const e of events) {
    if (e.type !== 'system') continue;
    const se = e as SystemCompactBoundaryEvent;
    if (se.subtype !== 'compact_boundary' || !se.compactMetadata) continue;
    compactBoundaries.push({
      timestamp: se.timestamp ?? '',
      preTokens: compactPreTokens(se),
      postTokens: se.compactMetadata.postTokens ?? 0,
      ...(se.compactMetadata.durationMs !== undefined && {
        durationMs: se.compactMetadata.durationMs,
      }),
      ...(se.compactMetadata.trigger !== undefined && {
        trigger: se.compactMetadata.trigger,
      }),
    });
  }

  // PreCompact fallback: add boundaries from artisyn PreCompact events not matched to existing ones.
  // compact_boundary always fires AFTER PreCompact (compaction takes 30-180s), so we look for a
  // compact_boundary within 10 minutes that starts after the PreCompact timestamp.
  for (const e of events) {
    if (e.type !== 'artisyn') continue;
    const ae = e as {
      type: string;
      hook_event_name?: string;
      timestamp?: string;
    };
    if (ae.hook_event_name !== 'PreCompact' || !ae.timestamp) continue;
    const aeTs = Date.parse(ae.timestamp);
    const TEN_MINUTES = 10 * 60 * 1000;
    const alreadyCovered = compactBoundaries.some((cb) => {
      const cbTs = Date.parse(cb.timestamp);
      // compact_boundary fires after PreCompact, within 10 minutes
      return !Number.isNaN(cbTs) && cbTs >= aeTs && cbTs - aeTs < TEN_MINUTES;
    });
    if (!alreadyCovered) {
      compactBoundaries.push({ timestamp: ae.timestamp });
    }
  }

  return {
    summary,
    turns,
    mcpCalls,
    compactBoundaries,
    hasStopFailure,
    repoRoot: displayRepoRoot,
    unattributedPermissionEvents,
    agentTypes,
  };
}

/**
 * Effort mix of a session tree for the header: the lead's turns, every loaded sub-agent log,
 * and — for a direct sub-agent whose log is not loaded yet — the level it was asked for or
 * inherits (see `resolveAgentEffort`).
 */
function treeEffortMix(
  turns: readonly PromptTurn[],
  subagentLogs: Map<string, Record<string, unknown>[]> | undefined,
  subagentStats: Record<string, SubagentStatEntry> | undefined,
): SessionSummary['effortMix'] {
  const lists = turns.map((t) => t.effortMix);
  for (const log of subagentLogs?.values() ?? []) {
    lists.push(resolveAgentEffort(undefined, log, null).mix);
  }
  for (const t of turns) {
    for (const a of t.agentActivations) {
      if (subagentLogs?.has(a.agentId)) continue;
      const model =
        (subagentStats?.[`agent-${a.agentId}`] ?? subagentStats?.[a.agentId])
          ?.model ?? null;
      lists.push(resolveAgentEffort(a, undefined, model).mix);
    }
  }
  return mergeEffortMix(...lists);
}

/** DD-6 display form of a root: forward slashes, no trailing slash. */
function toDisplayRoot(root: string): string {
  return root.replace(/\\/g, '/').replace(/\/+$/, '');
}

// ---------------------------------------------------------------------------
// Exported utility functions
// ---------------------------------------------------------------------------

export const SYSTEM_BLOCK_RE =
  /<(local-command-caveat|system-reminder|command-name|command-message|command-args|local-command-stdout|ide_opened_file)>[\s\S]*?<\/\1>/gi;

export function stripSystemBlocks(text: string): string {
  return text
    .replace(SYSTEM_BLOCK_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function getPromptText(turn: PromptTurn): string {
  const content = turn.userEvent.message?.content;
  if (!content) return '';
  if (typeof content === 'string') {
    // New slash-command format starts with <command-message>.
    // Reconstruct the full command: <command-name> (has the / prefix) + <command-args>.
    if (content.trimStart().startsWith('<command-message>')) {
      const nameMatch = content.match(
        /<command-name>([\s\S]*?)<\/command-name>/,
      );
      const argsMatch = content.match(
        /<command-args>([\s\S]*?)<\/command-args>/,
      );
      const cmdName = nameMatch?.[1].trim() ?? '';
      const args = argsMatch?.[1].trim() ?? '';
      if (cmdName && args) return `${cmdName} ${args}`;
      if (cmdName) return cmdName;
      return args;
    }
    // Old format (<command-name> prefix) is filtered by isQualifyingUserEvent;
    // fall back to args text for safety.
    const argsMatch = content.match(/<command-args>([\s\S]*?)<\/command-args>/);
    if (argsMatch) return argsMatch[1].trim();
    return content;
  }
  const parts = content
    .filter((block) => block.type === 'text' && block.text)
    .map((block) => block.text as string);
  return parts.join('\n\n');
}

export function formatDuration(ms: number): string {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Format workflow duration: "Xm Ys" when ≥60 s, "Xs" when <60 s. */
export function formatWorkflowDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/**
 * Context size before a compaction; undefined for another event or a record without the number,
 * so a transcript of an unknown format never puts `undefined` into the token figures.
 */
function compactPreTokens(
  event: SystemCompactBoundaryEvent,
): number | undefined {
  if (event.subtype !== 'compact_boundary') return undefined;
  const preTokens = event.compactMetadata?.preTokens;
  return typeof preTokens === 'number' ? preTokens : undefined;
}

export function formatInt(n: number): string {
  return n.toLocaleString();
}

/** Local `YYYY-MM-DD HH:mm:ss`; delegates to the shared {@link formatLocalTimestamp}. */
export function formatTimestamp(ts: string | undefined): string {
  return formatLocalTimestamp(ts);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${n}`;
}

export function extractSystemPromptBytes(
  _events: TelemetryEvent[],
): number | undefined {
  // STUB: exact log event field TBD; confirm against real data before implementing.
  return undefined;
}
