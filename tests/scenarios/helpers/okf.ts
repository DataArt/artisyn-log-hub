/**
 * okf.ts — OKF (knowledge base) session trees for the OKF usage scenarios
 * (docs/tasks/todo/2026-10-27-okf-usage-tab/impl-plan.md, DD-36).
 *
 * `okfSessionTree()` builds, inline and without a golden fixture, what the hook uploads for one
 * session tree that reads a repository's KB:
 *   - an `artisyn` body with the `okf-snapshot-ref` line, the full `okf-snapshot` line (unless the
 *     snapshot is sent ref-only or the session stands for an old hook without OKF support), and
 *     the prompt_start / prompt_stop pair that gives the session its repository, branch and
 *     `git.root`;
 *   - a `claude` body for the main agent and one `claude-subagent` body per sub-agent, whose
 *     tool calls (Read, Grep, Bash, Edit) are what the server's OKF extraction turns into
 *     `session_okf_access` rows — the only rows the OKF tab counts (since 2026-11-21 nothing
 *     writes `session_okf_event` / `session_okf_pointer` rows any more).
 *     Each Read's `tool_result` is `bytes` long unless the action gives its `result` text, so the
 *     read bytes are exactly what the scenario says.
 *
 * `uploadOkfSessionTree()` posts them in hook order (artisyn first, so the repo roots are known
 * when the transcripts land) through `POST /api/v2/logs` and waits until the queue is idle.
 * Because no golden fixture changes, the gs-01…gs-09 session counts other scenarios assert stay
 * the same.
 */
import { createHash } from 'crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import type { Pool } from 'pg';
import { ndjson } from './ingest';
import { waitForQueueIdle } from './queue';

const DAY_MS = 24 * 60 * 60 * 1000;
const MODEL = 'claude-sonnet-4-6';
const USAGE = { input_tokens: 40, output_tokens: 10 };

/** The working directory every OKF session reports as its `git.root` (POSIX, OS-independent). */
export const OKF_REPO_ROOT = '/work/okf-repo';

/** One file of a snapshot bundle (repo-relative path). */
export interface OkfSnapshotFileSpec {
  path: string;
  /** UTF-8 bytes on disk. Default 1000. */
  size?: number;
  /** Gitignored. Default false. */
  ignored?: boolean;
  /**
   * OKF v0.3 (hook 3.1.0+): the file's front-matter metadata exactly as the hook sends it
   * (snake_case keys). Omitted = an older hook (no `meta` on the wire).
   */
  meta?: OkfFileMetaSpec;
}

/** Hook 3.1.0 per-file front-matter metadata (okf-snapshot.md, DD-H3). */
export interface OkfFileMetaSpec {
  frontMatter: boolean;
  hasGenerated: boolean;
  hasTimestamp: boolean;
  type?: string;
  status?: string;
  superseded_by?: string;
  stale_after?: string;
}

/** One bundle: its root folder and its files (its `index.md` is added when missing). */
export interface OkfBundleSpec {
  root: string;
  /** Gitignored `index.md` → the whole bundle is ignored. Default false. */
  ignored?: boolean;
  /** OKF v0.3 (hook 3.1.0+): the bundle index's `okf_version` / `title` / `description`. */
  okfVersion?: string;
  title?: string;
  description?: string;
  files: Array<string | OkfSnapshotFileSpec>;
}

/** What the snapshot the hook detected looks like. */
export interface OkfSnapshotSpec {
  bundles: OkfBundleSpec[];
}

/**
 * One tool call of an agent, in transcript order:
 *  - `read`: the Read tool on a repo-relative file. Its result is `result` when given (e.g. an
 *    article text that names code paths in back-ticks — the pointers of 2026-11-03 DD-8), else
 *    `bytes` long (default 1000). `offset` / `limit` make it a ranged (section) read (DD-4);
 *  - `grep`: the Grep tool over a repo-relative folder (or file) with `pattern` (default
 *    `TODO`), result `result` when given (e.g. `No matches found` — a search that found
 *    nothing, package 3's trail `hit`), else `bytes` long (default 100);
 *  - `bash`: the Bash tool with `command` as given (paths in it are the caller's business), its
 *    result `result` (default empty);
 *  - `psRead`: the PowerShell tool reading a repo-relative file — `Get-Content '<absolute path>'`,
 *    its result `result` (default 1000 chars);
 *  - `edit`: the Edit tool on a repo-relative file.
 */
export type OkfAction =
  | { read: string; bytes?: number; result?: string; offset?: number; limit?: number }
  | { grep: string; bytes?: number; pattern?: string; result?: string }
  | { bash: string; result?: string }
  | { psRead: string; result?: string }
  | { edit: string };

export interface OkfSubAgentSpec {
  /** String session id of the sub-agent (the hook's `agent-<id>`). */
  agentId: string;
  /**
   * The task the parent gave it — its first user message. A code path named here is already
   * known to the sub-agent, so the same path in a later article read is not a new pointer (DD-9).
   */
  task: string;
  /** The Agent tool's `description` (`.meta.json`), sent as `agentDescription`; omitted when unset. */
  description?: string;
  actions: OkfAction[];
}

export interface OkfSessionTreeSpec {
  sessionId: string;
  /** Git remote of the repository. */
  repoUrl: string;
  /** The repository's `git.root` and every line's `cwd`. Default `OKF_REPO_ROOT`. */
  repoRoot?: string;
  /** Default `main`. */
  branch?: string;
  /** The user's prompt. Default `read the KB`. */
  prompt?: string;
  /** Session start. Default one day ago, so "last 30 days" ranges include it. */
  at?: Date;
  /** Main-agent tool calls, in order. */
  actions?: OkfAction[];
  subAgents?: OkfSubAgentSpec[];
  /**
   * The KB snapshot the hook sent. `null` = an old hook without OKF support: no OKF line at
   * all, the session stays unbound (`okf_snapshot_id` null).
   */
  snapshot: OkfSnapshotSpec | null;
  /**
   * `false`: the hook already knew the id, so this upload carries only the `okf-snapshot-ref`
   * line (the snapshot must already be stored for the same user). Default true (full line too).
   */
  sendFull?: boolean;
  /**
   * Hook 5.0.0+: `okf-external-snapshot` lines of OKF knowledge bases outside the repository
   * (2026-12-11 okf-external-kb-bundles), appended to the artisyn body. A raw object is sent as
   * it is (a malformed line); a spec is built by `okfExternalSnapshotLine`.
   */
  external?: Array<OkfExternalSpec | { raw: Record<string, unknown> }>;
}

/** One external OKF knowledge base as the hook reports it (`okf-external-snapshot`). */
export interface OkfExternalSpec {
  /** Normalised absolute root (the key), e.g. `/work/team-kb`. */
  key: string;
  /** Default now. */
  takenAt?: string;
  /** Every file and the index gitignored / not in git. Default false. */
  ignored?: boolean;
  /** File paths relative to the key (the root's `index.md` is added when missing). */
  files: Array<string | { path: string; size?: number }>;
  /** Stub line: the files are left out. */
  omitted?: 'max-files' | 'max-bundles';
}

/** An `okf-external-snapshot` line (hook 5.0.0 shape) with a sha256 id of its content. */
export function okfExternalSnapshotLine(spec: OkfExternalSpec): Record<string, unknown> {
  const ignored = spec.ignored ?? false;
  const files = spec.files.map((f) => (typeof f === 'string' ? { path: f } : f));
  if (!files.some((f) => f.path === 'index.md')) files.push({ path: 'index.md' });
  // Hook 5.0.0 always sends the front-matter metadata: an OKF 0.3 index and typed articles.
  const bundles =
    spec.omitted !== undefined
      ? []
      : [
          {
            root: spec.key,
            index: 'index.md',
            ignored,
            okfVersion: '0.3',
            files: files
              .map((f) => ({
                path: f.path,
                ignored,
                size: f.size ?? 1000,
                hash: createHash('sha256').update(`okf-external:${spec.key}/${f.path}:${f.size ?? 1000}`).digest('hex'),
                meta: {
                  frontMatter: true,
                  hasGenerated: true,
                  hasTimestamp: false,
                  type: f.path === 'index.md' ? 'Index' : 'Article',
                },
              }))
              .sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)),
          },
        ];
  const okfExternalSnapshotId = createHash('sha256')
    .update(JSON.stringify([spec.key, spec.omitted ?? null, 0, bundles]))
    .digest('hex');
  return {
    type: 'okf-external-snapshot',
    schemaVersion: 1,
    okfExternalSnapshotId,
    key: spec.key,
    takenAt: spec.takenAt ?? new Date().toISOString(),
    ...(spec.omitted !== undefined ? { omitted: spec.omitted } : {}),
    bundles,
  };
}

/** One upload of the tree, exactly as the hook would send it. */
export interface OkfUpload {
  params: Record<string, string>;
  body: string;
}

export interface OkfSessionTree {
  /** In upload order: artisyn, claude, then every claude-subagent. */
  uploads: OkfUpload[];
  /** The DD-14 id of the snapshot, or null when `snapshot` is null. */
  okfSnapshotId: string | null;
  /** The snapshot body as stored in `okf_snapshots.body` (null without a snapshot). */
  snapshotBody: OkfSnapshotBody | null;
}

export interface OkfSnapshotBody {
  type: 'okf-snapshot';
  okfSnapshotId: string;
  schemaVersion: 1;
  bundles: Array<{
    root: string;
    index: string;
    ignored: boolean;
    files: Array<{ path: string; ignored: boolean; size: number; hash: string; meta?: OkfFileMetaSpec }>;
    okfVersion?: string;
    title?: string;
    description?: string;
  }>;
}

/** The DD-13 body of `spec`, with the DD-14 id (sorted bundles and files, never mtime). */
export function okfSnapshotBody(spec: OkfSnapshotSpec): OkfSnapshotBody {
  const bundles = spec.bundles
    .map((b) => {
      const index = `${b.root}/index.md`;
      const files: OkfSnapshotFileSpec[] = b.files.map((f) => (typeof f === 'string' ? { path: f } : f));
      if (!files.some((f) => f.path === index)) files.push({ path: index });
      // The new fields are added only when given, so an old-hook spec keeps its old id.
      return {
        root: b.root,
        index,
        ignored: b.ignored ?? false,
        files: files
          .map((f) => ({
            path: f.path,
            ignored: f.path === index ? (b.ignored ?? f.ignored ?? false) : (f.ignored ?? false),
            size: f.size ?? 1000,
            hash: createHash('sha256').update(`okf-scenario:${f.path}:${f.size ?? 1000}`).digest('hex'),
            ...(f.meta === undefined ? {} : { meta: f.meta }),
          }))
          .sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)),
        ...(b.okfVersion === undefined ? {} : { okfVersion: b.okfVersion }),
        ...(b.title === undefined ? {} : { title: b.title }),
        ...(b.description === undefined ? {} : { description: b.description }),
      };
    })
    .sort((x, y) => (x.root < y.root ? -1 : x.root > y.root ? 1 : 0));
  const okfSnapshotId = createHash('sha256').update(JSON.stringify(bundles)).digest('hex');
  return { type: 'okf-snapshot', okfSnapshotId, schemaVersion: 1, bundles };
}

const abs = (rel: string, root: string = OKF_REPO_ROOT): string => `${root}/${rel.replace(/\/+$/, '')}`;

/**
 * One tool call of an agent transcript: the `tool_use` block (its `id` is filled in) and the
 * `tool_result` content it got. `isError` adds `is_error: true` to the result.
 */
export interface AgentToolStep {
  name: string;
  input: Record<string, unknown>;
  result: string;
  isError?: boolean;
}

/** Where an agent transcript runs and when (shared by the OKF and the Tools/MCP builders). */
export interface AgentTranscriptOptions {
  /** The `sessionId` every line carries (the root session id, also for a sub-agent). */
  sessionId: string;
  /** Prefix of every uuid, message id and `tool_use` id (`toolu_<idPrefix>_<i>`). */
  idPrefix: string;
  /** The first user message. */
  prompt: string;
  /** Time of the first user message; step i's `tool_use` is at +10 + 10·i s, its result 1 s later. */
  start: Date;
  /** Every line is a sidechain line (a sub-agent transcript). */
  sidechain: boolean;
  /** The `cwd` every line carries. */
  cwd: string;
}

/** The `tool_use` id of step `index` in a transcript built with `idPrefix`. */
export function agentToolUseId(idPrefix: string, index: number): string {
  return `toolu_${idPrefix}_${index}`;
}

/** When step `index`'s `tool_use` and (1 s later) its `tool_result` are written, given `start`. */
export function agentStepAt(start: Date, index: number): { toolUse: Date; result: Date } {
  return {
    toolUse: new Date(start.getTime() + (10 + index * 10) * 1000),
    result: new Date(start.getTime() + (11 + index * 10) * 1000),
  };
}

/**
 * The user / assistant / tool-result lines of one agent's transcript: the prompt, one
 * assistant `tool_use` + user `tool_result` pair per step, and a closing «Done.» answer.
 */
export function agentTranscriptLines(o: AgentTranscriptOptions, steps: readonly AgentToolStep[]): object[] {
  const { sessionId, idPrefix, prompt, start, sidechain } = o;
  const common = { sessionId, cwd: o.cwd, ...(sidechain ? { isSidechain: true } : {}) };
  const at = (s: number) => new Date(start.getTime() + s * 1000).toISOString();
  const lines: object[] = [
    { type: 'user', uuid: `${idPrefix}-u0`, timestamp: at(0), ...common, message: { role: 'user', content: prompt } },
  ];
  let parent = `${idPrefix}-u0`;
  steps.forEach((step, i) => {
    const toolId = agentToolUseId(idPrefix, i);
    const toolUse = { type: 'tool_use', id: toolId, name: step.name, input: step.input };
    const toolResult = {
      type: 'tool_result',
      tool_use_id: toolId,
      content: step.result,
      ...(step.isError ? { is_error: true } : {}),
    };
    const a = `${idPrefix}-a${i}`;
    const r = `${idPrefix}-r${i}`;
    lines.push(
      {
        type: 'assistant',
        uuid: a,
        parentUuid: parent,
        timestamp: at(10 + i * 10),
        ...common,
        message: { id: `msg_${idPrefix}_${i}`, role: 'assistant', model: MODEL, usage: USAGE, content: [toolUse] },
      },
      {
        type: 'user',
        uuid: r,
        parentUuid: a,
        timestamp: at(11 + i * 10),
        ...common,
        message: { role: 'user', content: [toolResult] },
      },
    );
    parent = r;
  });
  lines.push({
    type: 'assistant',
    uuid: `${idPrefix}-done`,
    parentUuid: parent,
    timestamp: at(20 + steps.length * 10),
    ...common,
    message: {
      id: `msg_${idPrefix}_done`,
      role: 'assistant',
      model: MODEL,
      usage: USAGE,
      content: [{ type: 'text', text: 'Done.' }],
    },
  });
  return lines;
}

/** The tool step of one OKF action (Read / Grep / Bash / PowerShell / Edit under `root`). */
function okfStep(action: OkfAction, root: string = OKF_REPO_ROOT): AgentToolStep {
  if ('read' in action) {
    const input: Record<string, unknown> = { file_path: abs(action.read, root) };
    if (action.offset !== undefined) input.offset = action.offset;
    if (action.limit !== undefined) input.limit = action.limit;
    return { name: 'Read', input, result: action.result ?? 'r'.repeat(action.bytes ?? 1000) };
  }
  if ('grep' in action) {
    return {
      name: 'Grep',
      input: { pattern: action.pattern ?? 'TODO', path: abs(action.grep, root) },
      result: action.result ?? 'g'.repeat(action.bytes ?? 100),
    };
  }
  if ('bash' in action) {
    return { name: 'Bash', input: { command: action.bash }, result: action.result ?? '' };
  }
  if ('psRead' in action) {
    return {
      name: 'PowerShell',
      input: { command: `Get-Content '${abs(action.psRead, root)}'` },
      result: action.result ?? 'p'.repeat(1000),
    };
  }
  return {
    name: 'Edit',
    input: { file_path: abs(action.edit, root), old_string: 'old', new_string: 'new' },
    result: 'The file has been updated.',
  };
}

/** The user / assistant / tool-result lines of one OKF agent's transcript. */
function agentLines(
  sessionId: string,
  idPrefix: string,
  prompt: string,
  actions: readonly OkfAction[],
  start: Date,
  sidechain: boolean,
  root: string = OKF_REPO_ROOT,
): object[] {
  return agentTranscriptLines({ sessionId, idPrefix, prompt, start, sidechain, cwd: root }, actions.map((a) => okfStep(a, root)));
}

/** The uploads of one OKF session tree (DD-36). */
export function okfSessionTree(spec: OkfSessionTreeSpec): OkfSessionTree {
  const start = spec.at ?? new Date(Date.now() - DAY_MS);
  const prompt = spec.prompt ?? 'read the KB';
  const root = spec.repoRoot ?? OKF_REPO_ROOT;
  const git = { repo: spec.repoUrl, branch: spec.branch ?? 'main', root, worktreeRoot: root };
  const snapshot = spec.snapshot === null ? null : okfSnapshotBody(spec.snapshot);
  const sendFull = spec.sendFull ?? true;

  const okfLines: object[] =
    snapshot === null
      ? []
      : [
          { type: 'okf-snapshot-ref', okfSnapshotId: snapshot.okfSnapshotId },
          ...(sendFull ? [snapshot] : []),
        ];
  const subAgents = spec.subAgents ?? [];
  const endAt = new Date(start.getTime() + (60 + subAgents.length * 60 + (spec.actions?.length ?? 0) * 10) * 1000);
  const externalLines = (spec.external ?? []).map((e) => ('raw' in e ? e.raw : okfExternalSnapshotLine(e)));
  const artisyn = ndjson([
    ...okfLines,
    ...externalLines,
    { event: 'prompt_start', timestamp: start.toISOString(), session_id: spec.sessionId, prompt, git },
    { event: 'prompt_stop', timestamp: endAt.toISOString(), session_id: spec.sessionId },
  ]);
  const artisynParams: Record<string, string> = { sessionId: spec.sessionId, type: 'artisyn' };
  if (snapshot !== null) {
    artisynParams.okfSnapshotId = snapshot.okfSnapshotId;
    if (sendFull) artisynParams.okfSnapshotFull = '1';
  }

  const uploads: OkfUpload[] = [
    { params: artisynParams, body: artisyn },
    {
      params: { sessionId: spec.sessionId, type: 'claude' },
      body: ndjson(agentLines(spec.sessionId, spec.sessionId, prompt, spec.actions ?? [], start, false, root)),
    },
  ];
  subAgents.forEach((agent, i) => {
    const agentStart = new Date(start.getTime() + (30 + i * 60) * 1000);
    uploads.push({
      params: {
        sessionId: agent.agentId,
        type: 'claude-subagent',
        parentSessionId: spec.sessionId,
        ...(agent.description ? { agentDescription: agent.description } : {}),
      },
      body: ndjson(agentLines(spec.sessionId, agent.agentId, agent.task, agent.actions, agentStart, true, root)),
    });
  });
  return { uploads, okfSnapshotId: snapshot?.okfSnapshotId ?? null, snapshotBody: snapshot };
}

/**
 * Uploads the tree with `apiKey` in hook order, throws on any non-201, then waits until the key
 * owner's queue is idle so the session, its OKF rows and its snapshot binding are queryable.
 */
export async function uploadOkfSessionTree(
  api: APIRequestContext,
  apiKey: string,
  spec: OkfSessionTreeSpec,
  queue: { db: Pool; userId: number },
): Promise<OkfSessionTree> {
  const tree = okfSessionTree(spec);
  await postUploadsInOrder(api, apiKey, tree.uploads, queue);
  return tree;
}

/**
 * Posts `uploads` with `apiKey` one by one through `POST /api/v2/logs`, throws on any non-201,
 * and waits after each until the key owner's queue is idle — hook order, so the artisyn log
 * (repository, roots, snapshot binding) is processed before the transcripts that follow it.
 */
export async function postUploadsInOrder(
  api: APIRequestContext,
  apiKey: string,
  uploads: readonly OkfUpload[],
  queue: { db: Pool; userId: number },
): Promise<void> {
  for (const u of uploads) {
    const res = await api.post('/api/v2/logs', {
      params: u.params,
      headers: { 'Content-Type': 'application/x-ndjson', 'X-API-Key': apiKey },
      data: u.body,
    });
    if (res.status() !== 201) {
      throw new Error(`Uploading ${u.params.type} of ${u.params.sessionId} failed (${res.status()}): ${await res.text()}`);
    }
    await waitForQueueIdle(queue.db, queue.userId);
  }
}

/**
 * OKF tab quick wins: the OKF tree on the open page needs no sideways scroll at 1280 px and at
 * 1600 px (its `overflow-x-auto` is only a safety net). The viewport is restored afterwards.
 */
export async function expectOkfTreeFits(page: Page): Promise<void> {
  const before = page.viewportSize();
  try {
    for (const width of [1280, 1600]) {
      await page.setViewportSize({ width, height: before?.height ?? 900 });
      await expect
        .poll(() => page.getByTestId('okf-tree').evaluate((el) => el.scrollWidth - el.clientWidth), {
          message: `the OKF tree scrolls sideways at ${width} px`,
        })
        .toBeLessThanOrEqual(0);
    }
  } finally {
    if (before) await page.setViewportSize(before);
  }
}

/**
 * The OKF view on the open page shows its top without scrolling at 1600×1000: the summary line,
 * Versions (or the old-hook line that replaces Versions and Wrong format), Wrong format and the
 * first hot-files row are inside the viewport. The viewport is restored afterwards.
 */
export async function expectOkfViewFits(page: Page): Promise<void> {
  const before = page.viewportSize();
  try {
    await page.setViewportSize({ width: 1600, height: 1000 });
    const at = 'at 1600×1000';
    await expect(page.getByTestId('okf-summary'), `the summary line is above the fold ${at}`).toBeInViewport({ ratio: 0.9 });
    const oldHook = (await page.getByTestId('okf-old-hook-line').count()) > 0;
    if (oldHook) {
      await expect(page.getByTestId('okf-old-hook-line'), `the old-hook line is above the fold ${at}`).toBeInViewport({ ratio: 0.9 });
    } else {
      await expect(page.getByTestId('okf-versions'), `Versions is above the fold ${at}`).toBeInViewport({ ratio: 0.9 });
      await expect(page.getByTestId('okf-format'), `Wrong format is above the fold ${at}`).toBeInViewport({ ratio: 0.9 });
    }
    await expect(page.getByTestId('okf-hot-row').first(), `the first hot-files row is above the fold ${at}`).toBeInViewport({
      ratio: 0.9,
    });
  } finally {
    if (before) await page.setViewportSize(before);
  }
}
