/**
 * OKF usage — per-node access extraction (FR-1, FR-2, FR-6; impl-plan DD-1..DD-8, DD-27).
 *
 * Walks one `claude` / `claude-subagent` transcript (one tree node) and turns its tool calls into
 * `session_okf_access` rows: which repo paths the node read, searched, listed or wrote, how many
 * result bytes each got and in which order it first touched them. Pure: no DB, no filesystem; the
 * shell parsers are handed in (`getServerShellParsers()`), and a `null` parser skips that shell's
 * calls only (Bash or PowerShell).
 *
 * Rules (pinned by `docs/knowledgebase/algorithms/okf-access-extraction.md`):
 * - Bytes = UTF-8 bytes of the call's `tool_result` text (string content, or the concatenated
 *   `text` blocks; images count 0) — DD-1.
 * - Op per tool (DD-3): Read → `read` (file); Edit / MultiEdit / Write / NotebookEdit → `write`
 *   (bytes 0); Grep → `grep` (file when its `path` names a file, else the folder, cwd when absent);
 *   Glob → `list` (folder = `path` or cwd plus the static prefix of `pattern`); Bash and
 *   PowerShell → their `analyzeShellCommand` `readAccess` kinds plus `write` for `changes`.
 * - A call's bytes are split over its resolved read/grep/list paths in proportion to each file's
 *   size in `options.snapshotFiles` (`Math.floor` per path, the remainder to the first); when
 *   there is no snapshot map, a target has no known size (folders never have one) or the sizes
 *   sum to 0, the split is even, the remainder to the first (DD-2, value-view DD-7). Every path
 *   gets `calls += 1`; write paths get 0 bytes.
 * - Ranges (value-view DD-3/DD-4): a Read with `offset` / `limit`, or a shell read with a known
 *   `range` (`sed -n 'a,bp'`, `head -n N`, `tail -n N`), is a ranged read; its row gets
 *   `rangedCalls += 1` and `rangedBytes += <its bytes>`, both also counted in `calls` / `bytes`.
 * - Search hits (value-view DD-6): a `grep` / `list` access whose call result is not an error
 *   and, trimmed, is neither empty nor `No files found` / `No matches found` adds 1 to the row's
 *   `searchHits`.
 * - A shell `list` of a path with an extension (`ls a.md`) yields no access at all (FR-8).
 * - The absolute paths of a call come from `extractOkfAccessPaths` (`@loghub/okf-access`, shared
 *   with the hook); the op, range and pattern rules above live there.
 * - Paths resolve to repo-relative keys through `resolveRepoPath` (DD-5, DD-6); a path outside
 *   every root, or any path when the node has no root, yields nothing. File rows are kept only for
 *   `.md` files; folder rows (`<rel>/`, repo root `/`) for any folder (DD-3, DD-4).
 * - External KB (FR-9 of the external-KB task): with `options.externalSnapshots`, a path outside
 *   every repo root that lies under an external bundle root (deepest root wins) is keyed
 *   `ext:<root>/<path>` (`okf-external-match.ts`) and then follows every rule above — byte split
 *   (sizes from the external listing), ranges, ops, KB-article test against that listing.
 * - `afterOwnEdit`: a `read` / `grep` of a path this node already wrote (DD-7).
 * - A `tool_use` id seen twice counts once, first occurrence wins (DD-8).
 * - `seq` = 1-based rank of the path's first stored access in the node; all rows of one path share
 *   it (DD-27).
 *
 * `extractOkfDetail` adds, from the same walk (value-view DD-1..DD-10):
 * - `ord`: 1-based index of a tool call among the node's tool calls after the duplicate-id rule;
 *   events, pointer rows and the sequence share it (DD-2).
 * - Code events: one per resolved access path of a call, except `.md` files of the snapshot (no
 *   snapshot → all); op read → `read`, grep / list → `search`, write → `write`; a path with a
 *   segment in `OKF_EVENT_SKIP_SEGMENTS` or longer than `OKF_PATH_MAX_CHARS` is dropped; the
 *   pattern is cut to `OKF_PATTERN_MAX_CHARS` (Glob keeps none); at most `OKF_EVENT_CAP_PER_NODE`
 *   events, beyond it `truncated` (DD-5).
 * - Pointer rows: a call that reads exactly one stored `.md` key yields one row per pointer span of
 *   its result text (`extractPointerSpans`; none from an error result), each with its candidate
 *   paths (`pointerCandidates`, against the article's folder and the longest `bundleRoots` entry
 *   containing it). `isNew` = the span text is not named in the node's earlier text (user text
 *   incl. prompt and system reminders, assistant text, tool_result text, in transcript order);
 *   `partial` per `isPartialResult`. After the walk the stored `pointer` is the first candidate
 *   that is a snapshot file or was touched by the node, else (bare span) the repo-relative
 *   candidate, else the first; `followed` = a later call of the node touched some candidate or a
 *   path under it; rows of one read naming the same pointer merge (first kept, `isNew` /
 *   `followed` OR-ed); `seq` `newPointers` carry the stored pointers (DD-P5). A partial read with
 *   no pointers stores one row
 *   with `pointer: ''`; a call reading several `.md` keys stores only such a `''` partial row per
 *   article. At most `OKF_POINTER_CAP_PER_NODE` rows, beyond it `truncated` (DD-8..DD-10).
 * - `seq`: every access of every call in order (`kb_*` ops for KB articles, code paths filtered
 *   like events), with range, pattern and the new pointers of a single-article KB read, and `hit`
 *   (the DD-6 search-hit test of the call's result) on search items; uncapped.
 */
import type { ShellParsers } from '@loghub/bash-view';
import {
  extractOkfAccessPaths,
  resolveRepoPath,
  toPosix,
  toolResultBytes,
  type OkfAccessOp,
  type OkfAccessPath,
} from '@loghub/okf-access';
import type { LineSource } from '../body-blocks/line-source';
import {
  collapseRepoRelative,
  truncateChangedPath,
} from '../change-surface/path-normalise';
import { ownString } from '../own-string';
import {
  OKF_EVENT_CAP_PER_NODE,
  OKF_EVENT_SKIP_SEGMENTS,
  OKF_PATH_MAX_CHARS,
  OKF_PATTERN_MAX_CHARS,
  OKF_POINTER_CAP_PER_NODE,
} from './okf-constants';
import {
  buildOkfExternalIndex,
  externalFileInfo,
  isExternalAccessKey,
  matchExternalPath,
  type OkfExternalIndex,
  type OkfExternalSnapshotInput,
} from './okf-external-match';
import {
  extractPointerSpans,
  findNewPointers,
  isPartialResult,
  pointerCandidates,
} from './okf-pointers';

export type { OkfAccessOp } from '@loghub/okf-access';
export {
  globStaticPrefix,
  hasExtension,
  toAbsolute,
  toolResultBytes,
} from '@loghub/okf-access';

/** One `session_okf_access` row of a node (without the node's session id). */
export interface OkfAccessRow {
  /** Repo-relative file path, or folder path ending in `/` (repo root = `/`). */
  pathKey: string;
  op: OkfAccessOp;
  afterOwnEdit: boolean;
  bytes: number;
  calls: number;
  seq: number;
  /** `read` calls of this row that carried a line range (DD-3/DD-4); included in `calls`. */
  rangedCalls: number;
  /** Bytes of those ranged calls; included in `bytes`. */
  rangedBytes: number;
  /** `grep` / `list` calls of this row whose result was a hit (DD-6). */
  searchHits: number;
}

/** Size and content hash of one file of the root's bound OKF snapshot. */
export interface OkfSnapshotFileInfo {
  size: number | null;
  hash: string | null;
}

export interface ExtractOkfAccessOptions {
  /**
   * `true` for a `claude-subagent` log, whose every line is a sidechain line. In a root log,
   * `isSidechain` lines belong to a sub-agent and are skipped (same rule as harness usage).
   */
  isSubagentLog?: boolean;
  /**
   * Files of the root's bound snapshot, keyed by repo-relative path. Drives the size-proportional
   * byte split (DD-7); absent → the even split.
   */
  snapshotFiles?: ReadonlyMap<string, OkfSnapshotFileInfo>;
  /**
   * Repo-relative root folders of the snapshot's bundles (`''` = repo root). A rooted pointer
   * (`/x`) that is not an absolute repo path, and the last candidate of a bare one, resolve
   * against the article's bundle root (DD-P4); absent → the repo root.
   */
  bundleRoots?: readonly string[];
  /**
   * Bodies of the external OKF snapshots bound to the tree's root session (FR-9 of the external
   * KB task). A path outside every repo root that lies under one of their roots becomes an
   * `ext:<root>/<path>` access (`okf-external-match.ts`); absent / empty → no external accesses,
   * the rows are exactly those without the option.
   */
  externalSnapshots?: readonly OkfExternalSnapshotInput[];
}

/** Result of one `tool_use` id (first result wins, DD-8), without its text. */
interface CallResult {
  bytes: number;
  isError: boolean;
  /** A grep / list call with this result is a hit (DD-6). */
  isHit: boolean;
  /** Index of the line that carries the result; its text is read from there on demand. */
  lineIndex: number;
}

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as AnyRecord)
    : null;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

/** Text of a tool_result: string content, or the concatenated `text` blocks. */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let out = '';
  for (const item of content) {
    const b = asRecord(item);
    if (b === null || b['type'] !== 'text') continue;
    const text = asString(b['text']);
    if (text !== null) out += text;
  }
  return out;
}

/** The `tool_result` blocks of a `user` line. */
function* toolResultBlocks(rec: AnyRecord): Generator<AnyRecord> {
  const content = asRecord(rec['message'])?.['content'];
  if (rec['type'] !== 'user' || !Array.isArray(content)) return;
  for (const block of content) {
    const b = asRecord(block);
    if (b !== null && b['type'] === 'tool_result') yield b;
  }
}

/** The text of the result of call `id`, from its line. */
function readResultText(
  entries: LineSource,
  id: string,
  lineIndex: number,
): string {
  const rec = asRecord(entries.at(lineIndex));
  if (rec === null) return '';
  for (const b of toolResultBlocks(rec)) {
    if (b['tool_use_id'] === id) return toolResultText(b['content']);
  }
  return '';
}

/** DD-6: a grep / list result is a hit when it is no error and has a non-empty, non-"no match" body. */
function isSearchHit(text: string, isError: boolean): boolean {
  if (isError) return false;
  const body = text.trim();
  return (
    body !== '' && body !== 'No files found' && body !== 'No matches found'
  );
}

function folderKey(rel: string): string {
  return rel === '' ? '/' : `${rel}/`;
}

/** A line range of a read: 1-based, `to` inclusive; `to: null` = to the end; negative `from` counts from the end. */
interface AccessRange {
  from: number;
  to: number | null;
}

/** One resolved access of a call, before aggregation. */
interface CallAccess {
  key: string;
  isFolder: boolean;
  op: OkfAccessOp;
  /** Read-side access: shares the call's result bytes (DD-2). */
  readSide: boolean;
  /** Line range of a ranged read (DD-4); null for a whole-file read and every other op. */
  range: AccessRange | null;
  /** Search pattern of a grep access (Grep `pattern`, Bash `BashReadAccess.pattern`); else null. */
  pattern: string | null;
  /** An `ext:` access of an external KB root. */
  external: boolean;
  /** External only: the matched root's snapshot listed no files (a stub line). */
  externalFilesUnknown: boolean;
}

/**
 * Size / hash of an access target: in-repo keys from the in-repo snapshot, `ext:` keys from the
 * external index. `undefined` when the relevant listing does not have it.
 */
function fileInfoOf(
  key: string,
  snapshotFiles: ReadonlyMap<string, OkfSnapshotFileInfo> | undefined,
  external: OkfExternalIndex | undefined,
): OkfSnapshotFileInfo | undefined {
  return isExternalAccessKey(key)
    ? externalFileInfo(external, key)
    : snapshotFiles?.get(key);
}

function isStoredKey(access: CallAccess): boolean {
  return access.isFolder || access.key.toLowerCase().endsWith('.md');
}

/** Line range of a package access: `offset` / `limit` back to `{ from, to }`. */
function rangeOf(access: OkfAccessPath): AccessRange | null {
  if (access.offset === undefined) return null;
  return {
    from: access.offset,
    to: access.limit === undefined ? null : access.offset + access.limit - 1,
  };
}

/**
 * Accesses of one tool call, in the order the bytes split and `seq` see them: the absolute paths
 * of {@link extractOkfAccessPaths}, resolved to repo-relative keys (`resolveRepoPath`); a path
 * outside every repo root is tried against the external KB roots (`ext:` key) and otherwise
 * dropped, and so is a root named as a file.
 */
function accessesOfCall(
  name: string,
  input: AnyRecord,
  cwd: string | null,
  roots: readonly string[],
  parsers: ShellParsers,
  external: OkfExternalIndex | undefined,
): CallAccess[] {
  const out: CallAccess[] = [];
  for (const access of extractOkfAccessPaths({ name, input }, cwd, parsers)) {
    const base = {
      isFolder: access.folder,
      op: access.op,
      readSide: access.op !== 'write',
      range: rangeOf(access),
      pattern: access.pattern ?? null,
    };
    // Keys are copies: a path of a shell call is a part of its whole command.
    const rel = resolveRepoPath(access.absPath, roots);
    if (rel !== null) {
      if (rel === '' && !access.folder) continue;
      out.push({
        ...base,
        key: ownString(access.folder ? folderKey(rel) : rel),
        external: false,
        externalFilesUnknown: false,
      });
      continue;
    }
    if (external === undefined) continue;
    const match = matchExternalPath(access.absPath, access.folder, external);
    if (match === null) continue;
    out.push({
      ...base,
      key: ownString(match.key),
      external: true,
      externalFilesUnknown: match.filesUnknown,
    });
  }
  return out;
}

/** Drop a repeated `(key, op)` within one call (two spellings of one path). */
function dedupeWithinCall(accesses: CallAccess[]): CallAccess[] {
  const seen = new Set<string>();
  return accesses.filter((a) => {
    const id = `${a.op}\0${a.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * DD-7: splits a call's result bytes over its read-side accesses — in proportion to each target's
 * snapshot size (`Math.floor` per path, the remainder to the first), or evenly (remainder to the
 * first) when there is no snapshot map, any target has no known size (folders never do) or the
 * sizes sum to 0. An `ext:` target takes its size from the external index.
 */
function splitBytes(
  total: number,
  readSide: readonly CallAccess[],
  snapshotFiles: ReadonlyMap<string, OkfSnapshotFileInfo> | undefined,
  external: OkfExternalIndex | undefined,
): Map<CallAccess, number> {
  const out = new Map<CallAccess, number>();
  if (readSide.length === 0) return out;
  let sizes: number[] | null = [];
  for (const a of readSide) {
    const size = a.isFolder
      ? null
      : (fileInfoOf(a.key, snapshotFiles, external)?.size ?? null);
    if (size === null || !Number.isFinite(size) || size < 0) {
      sizes = null;
      break;
    }
    sizes.push(size);
  }
  const sizeSum = sizes === null ? 0 : sizes.reduce((s, v) => s + v, 0);
  const shares =
    sizes !== null && sizeSum > 0
      ? sizes.map((size) => Math.floor((total * size) / sizeSum))
      : readSide.map(() => Math.floor(total / readSide.length));
  const remainder = total - shares.reduce((s, v) => s + v, 0);
  readSide.forEach((a, i) => out.set(a, shares[i] + (i === 0 ? remainder : 0)));
  return out;
}

/** Op of a code event (DD-5): read → `read`, grep / list → `search`, write → `write`. */
export type OkfEventOp = 'read' | 'search' | 'write';

/** One `session_okf_event` row of a node (without the node's session id) — DD-1a, DD-5. */
export interface OkfEventRow {
  /** Call ordinal of the node (DD-2). */
  ord: number;
  op: OkfEventOp;
  /** Repo-relative path; folders end in `/`, the repo root is `/`. */
  path: string;
  rangeFrom: number | null;
  rangeTo: number | null;
  /** Search pattern, cut to `OKF_PATTERN_MAX_CHARS`; null for reads, writes and Glob. */
  pattern: string | null;
}

/** One `session_okf_pointer` row of a node (without the node's session id) — DD-1a, DD-9, DD-10. */
export interface OkfPointerRow {
  articlePath: string;
  articleHash: string | null;
  /** Ordinal of the KB read call (DD-2). */
  readOrd: number;
  /** Repo-relative pointer; `''` marks a partial read with no pointers. */
  pointer: string;
  isNew: boolean;
  followed: boolean;
  partial: boolean;
}

/** Op of one ordered access of the facts sequence; `kb_*` = a KB article access. */
export type OkfSeqOp =
  | 'kb_read'
  | 'kb_search'
  | 'kb_write'
  | 'read'
  | 'search'
  | 'write';

/** One ordered access of a node, for the facts route (DD-1a). */
export interface OkfSeqItem {
  ord: number;
  op: OkfSeqOp;
  path: string;
  /** First line of a ranged read; negative counts from the end (`tail -n N`). */
  offset?: number;
  /** Line count of a ranged read with a known end. */
  limit?: number;
  pattern?: string;
  /** New pointers of a single-article KB read (DD-9). */
  newPointers?: string[];
  /**
   * Search items only (`kb_search` / `search`): the call's result was a hit — not an error and,
   * trimmed, neither empty nor `No files found` / `No matches found` (rule 11, read per request).
   */
  hit?: boolean;
}

/** Everything one node's transcript yields for OKF (DD-1). */
export interface OkfDetail {
  access: OkfAccessRow[];
  events: OkfEventRow[];
  pointers: OkfPointerRow[];
  seq: OkfSeqItem[];
  /** The event or pointer cap was hit (DD-5, DD-9). */
  truncated: boolean;
}

/** The part of {@link OkfDetail} that does not depend on the node's earlier text. */
export type OkfNodeAccess = Pick<OkfDetail, 'access' | 'truncated'>;

function eventOp(op: OkfAccessOp): OkfEventOp {
  if (op === 'grep' || op === 'list') return 'search';
  return op;
}

/** DD-5: a path with a skipped segment (`node_modules`, `.git`, `dist`, …). */
function hasSkipSegment(path: string): boolean {
  return path
    .split('/')
    .some((seg) => OKF_EVENT_SKIP_SEGMENTS.includes(seg.toLowerCase()));
}

/**
 * A KB article access: an `.md` file of the snapshot (any `.md` file when there is none). An
 * external access: an `.md` file listed by a bound external snapshot (any `.md` file under a root
 * whose line listed no files).
 */
function isKbArticle(
  access: CallAccess,
  snapshotFiles: ReadonlyMap<string, OkfSnapshotFileInfo> | undefined,
  external: OkfExternalIndex | undefined,
): boolean {
  if (access.isFolder || !access.key.toLowerCase().endsWith('.md')) {
    return false;
  }
  if (access.external) {
    return (
      access.externalFilesUnknown ||
      externalFileInfo(external, access.key) !== undefined
    );
  }
  return snapshotFiles === undefined || snapshotFiles.has(access.key);
}

/** The access's listing is known: an in-repo snapshot exists, or the external root listed files. */
function hasListing(
  access: CallAccess,
  snapshotFiles: ReadonlyMap<string, OkfSnapshotFileInfo> | undefined,
): boolean {
  return access.external
    ? !access.externalFilesUnknown
    : snapshotFiles !== undefined;
}

/** A code-side path kept for events and the sequence (DD-5). */
function isKeptCodePath(path: string): boolean {
  return path.length <= OKF_PATH_MAX_CHARS && !hasSkipSegment(path);
}

function cutPattern(pattern: string | null): string | null {
  return pattern === null
    ? null
    : ownString(pattern.slice(0, OKF_PATTERN_MAX_CHARS));
}

/** What a `text` block adds to the node's text. */
function textBlockPiece(block: AnyRecord): string {
  return `${asString(block['text']) ?? ''}\n`;
}

/**
 * What a user line adds to the node's text, piece by piece: its string, or its text blocks and
 * tool_result texts.
 */
function* userTextPieces(content: unknown): Generator<string> {
  if (typeof content === 'string') yield content;
  if (!Array.isArray(content)) return;
  for (const item of content) {
    const b = asRecord(item);
    if (b === null) continue;
    if (b['type'] === 'text') yield textBlockPiece(b);
    else if (b['type'] === 'tool_result') {
      yield `${toolResultText(b['content'])}\n`;
    }
  }
}

/** The whole text of a node: user and assistant text and tool results, in transcript order. */
function* nodeTextPieces(
  entries: LineSource,
  isSubagentLog: boolean,
): Generator<string> {
  for (const line of entries.only(['user', 'user-text', 'assistant'])) {
    const rec = line as AnyRecord;
    if (!isVisible(rec, isSubagentLog)) continue;
    const content = asRecord(rec['message'])?.['content'];
    if (rec['type'] === 'user') {
      yield* userTextPieces(content);
    } else if (rec['type'] === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        const b = asRecord(block);
        if (b !== null && b['type'] === 'text') yield textBlockPiece(b);
      }
    }
  }
}

/** A sidechain line of a root log belongs to a sub-agent. */
function isVisible(rec: AnyRecord, isSubagentLog: boolean): boolean {
  return isSubagentLog || rec['isSidechain'] !== true;
}

/** Every folder prefix of a path plus the path itself (`a/b/c.ts` → `a`, `a/b`, `a/b/c.ts`). */
function pathAndAncestors(path: string): string[] {
  const trimmed = path.replace(/\/+$/, '');
  if (trimmed === '') return [];
  const segs = trimmed.split('/');
  const out: string[] = [];
  for (let i = 1; i <= segs.length; i++) out.push(segs.slice(0, i).join('/'));
  return out;
}

/** Repo-relative folder of a file key (`''` at the repo root). */
function folderOf(key: string): string {
  const slash = key.lastIndexOf('/');
  return slash < 0 ? '' : key.slice(0, slash);
}

/** A bundle root as a repo-relative folder: no trailing `/`, `.` → `''`. */
function normaliseBundleRoot(root: string): string {
  const r = toPosix(root.trim()).replace(/\/+$/, '').replace(/^\.\//, '');
  return r === '.' ? '' : r;
}

/** DD-P4: the longest bundle root containing `articleKey`; none → the repo root `''`. */
function articleBundleRoot(
  articleKey: string,
  bundleRoots: readonly string[],
): string {
  let best = '';
  for (const r of bundleRoots) {
    if (r.length > best.length && articleKey.startsWith(`${r}/`)) best = r;
  }
  return best;
}

/** A pointer span of a single-article read, resolved in the final pass (DD-P5). */
interface PendingPointer {
  /** The stored row, or null when the per-node cap was already hit. */
  row: OkfPointerRow | null;
  readOrd: number;
  candidates: string[];
  /** Stored when no candidate is known: the repo-relative one for a bare span, else the first. */
  fallback: string;
  /** Pointer chosen in the final pass. */
  chosen: string;
  /** The span's text and the length of the node's text before the read (DD-9 new). */
  text: string;
  priorChars: number;
  isNew: boolean;
}

/**
 * Extracts everything OKF needs from one tree node's transcript lines (DD-1): the access rows, the
 * code events, the pointer rows of its KB reads and the ordered access sequence.
 *
 * `roots` are the session's candidate repo roots (as the `file-stats` extraction receives them);
 * with none, nothing is extracted (FR-2). A `null` parser in `parsers` skips that shell's calls
 * only (DD-10, DD-16).
 *
 * No text of the transcript is kept between the passes, only paths, counts and line indexes.
 */
export function extractOkfDetail(
  entries: LineSource,
  roots: readonly (string | null | undefined)[],
  parsers: ShellParsers,
  options: ExtractOkfAccessOptions = {},
): OkfDetail {
  return extractDetail(entries, roots, parsers, options, true);
}

/** Without `readsPriorText` pass 3 is skipped and no pointer is new. */
function extractDetail(
  entries: LineSource,
  roots: readonly (string | null | undefined)[],
  parsers: ShellParsers,
  options: ExtractOkfAccessOptions,
  readsPriorText: boolean,
): OkfDetail {
  const usableRoots = roots.filter(
    (r): r is string => typeof r === 'string' && r.trim() !== '',
  );
  if (usableRoots.length === 0) {
    return { access: [], events: [], pointers: [], seq: [], truncated: false };
  }
  const isSubagentLog = options.isSubagentLog === true;
  const snapshotFiles = options.snapshotFiles;
  const external = buildOkfExternalIndex(options.externalSnapshots);
  // External roots join as `ext:<root>` so an external article resolves its pointers against
  // its own bundle root; no repo-relative key starts with `ext:`.
  const bundleRoots = [
    ...(options.bundleRoots ?? []).map(normaliseBundleRoot),
    ...(external?.roots.map((r) => `ext:${r.root}`) ?? []),
  ];

  // Pass 1: result bytes, hit and error flag per tool_use id (first result wins, DD-8).
  const results = new Map<string, CallResult>();
  entries.only(['user']).forEach((line, lineIndex) => {
    const rec = line as AnyRecord;
    if (!isVisible(rec, isSubagentLog)) return;
    for (const b of toolResultBlocks(rec)) {
      const id = asString(b['tool_use_id']);
      if (id === null || results.has(id)) continue;
      const isError = b['is_error'] === true;
      results.set(id, {
        bytes: toolResultBytes(b['content']),
        isError,
        isHit: isSearchHit(toolResultText(b['content']), isError),
        lineIndex,
      });
    }
  });

  // Pass 2: tool calls in transcript order.
  const rows = new Map<string, OkfAccessRow>();
  const seqByKey = new Map<string, number>();
  const ownWritten = new Set<string>();
  const seenIds = new Set<string>();
  const events: OkfEventRow[] = [];
  const pointers: OkfPointerRow[] = [];
  const seq: OkfSeqItem[] = [];
  /** Path (and every folder above it) → ordinal of the last call that touched it (DD-9 followed). */
  const lastTouch = new Map<string, number>();
  /** Every resolved pointer span of the node, stored or beyond the cap (DD-P5). */
  const pending: PendingPointer[] = [];
  /** `seq` items of single-article KB reads → their pointer spans, rewritten at the end. */
  const seqNewPointers = new Map<OkfSeqItem, PendingPointer[]>();
  let truncated = false;
  /** Length of the node's text so far, as `nodeTextPieces` gives it. */
  let priorChars = 0;
  let ord = 0;
  let cwd: string | null = null;

  for (const line of entries) {
    const rec = line as AnyRecord;
    if (!isVisible(rec, isSubagentLog)) continue;
    const lineCwd = asString(rec['cwd']);
    if (lineCwd !== null && lineCwd !== '') cwd = lineCwd;
    const content = asRecord(rec['message'])?.['content'];
    if (rec['type'] === 'user') {
      for (const piece of userTextPieces(content)) priorChars += piece.length;
      continue;
    }
    if (rec['type'] !== 'assistant' || !Array.isArray(content)) continue;

    for (const block of content) {
      const b = asRecord(block);
      if (b === null) continue;
      if (b['type'] === 'text') {
        priorChars += textBlockPiece(b).length;
        continue;
      }
      if (b['type'] !== 'tool_use') continue;
      const id = asString(b['id']);
      if (id !== null) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
      }
      ord += 1;
      const name = asString(b['name']);
      const input = asRecord(b['input']);
      if (name === null || input === null) continue;

      const accesses = dedupeWithinCall(
        accessesOfCall(name, input, cwd, usableRoots, parsers, external),
      );
      if (accesses.length === 0) continue;

      const result = id === null ? undefined : results.get(id);
      const total = result?.bytes ?? 0;
      const bytesOf = splitBytes(
        total,
        accesses.filter((a) => a.readSide),
        snapshotFiles,
        external,
      );
      const hit = result?.isHit ?? false;

      // Reads are judged against the writes of earlier calls (DD-7), then this call's writes count.
      for (const access of accesses) {
        if (!isStoredKey(access)) continue;
        const pathKey = truncateChangedPath(access.key);
        let rank = seqByKey.get(pathKey);
        if (rank === undefined) {
          rank = seqByKey.size + 1;
          seqByKey.set(pathKey, rank);
        }
        const afterOwnEdit =
          (access.op === 'read' || access.op === 'grep') &&
          ownWritten.has(pathKey);
        const rowId = `${pathKey}\0${access.op}\0${afterOwnEdit ? 1 : 0}`;
        let row = rows.get(rowId);
        if (row === undefined) {
          row = {
            pathKey,
            op: access.op,
            afterOwnEdit,
            bytes: 0,
            calls: 0,
            seq: rank,
            rangedCalls: 0,
            rangedBytes: 0,
            searchHits: 0,
          };
          rows.set(rowId, row);
        }
        const bytes = bytesOf.get(access) ?? 0;
        row.bytes += bytes;
        row.calls += 1;
        if (access.op === 'read' && access.range !== null) {
          row.rangedCalls += 1;
          row.rangedBytes += bytes;
        }
        if ((access.op === 'grep' || access.op === 'list') && hit) {
          row.searchHits += 1;
        }
      }
      for (const access of accesses) {
        if (access.op === 'write')
          ownWritten.add(truncateChangedPath(access.key));
      }

      // Pointers of a KB read (DD-9, DD-10): single-article reads only.
      const kbReads = accesses.filter(
        (a) => a.op === 'read' && !a.isFolder && isStoredKey(a),
      );
      let newPointers: PendingPointer[] | null = null;
      const pushPointer = (row: OkfPointerRow): OkfPointerRow | null => {
        if (pointers.length >= OKF_POINTER_CAP_PER_NODE) {
          truncated = true;
          return null;
        }
        pointers.push(row);
        return row;
      };
      if (kbReads.length === 1) {
        const articleKey = kbReads[0].key;
        const articlePath = truncateChangedPath(articleKey);
        const articleHash =
          fileInfoOf(articleKey, snapshotFiles, external)?.hash ?? null;
        const text =
          id === null || result === undefined
            ? ''
            : readResultText(entries, id, result.lineIndex);
        const isError = result?.isError ?? false;
        const partial = isPartialResult(text, isError);
        const ctx = {
          articleDir: folderOf(articleKey),
          bundleRoot: articleBundleRoot(articleKey, bundleRoots),
          roots: usableRoots,
        };
        newPointers = [];
        let found = 0;
        for (const span of isError ? [] : extractPointerSpans(text)) {
          const candidates = pointerCandidates(span, ctx);
          if (candidates.length === 0) continue;
          found += 1;
          const repoRelative =
            span.kind === 'bare' ? collapseRepoRelative(span.path) : null;
          const fallback =
            repoRelative !== null && repoRelative !== ''
              ? repoRelative
              : candidates[0];
          const row = pushPointer({
            articlePath,
            articleHash,
            readOrd: ord,
            pointer: fallback,
            isNew: false,
            followed: false,
            partial,
          });
          const p: PendingPointer = {
            row,
            readOrd: ord,
            candidates,
            fallback,
            chosen: fallback,
            text: span.text,
            priorChars,
            isNew: false,
          };
          pending.push(p);
          newPointers.push(p);
        }
        if (found === 0 && partial) {
          pushPointer({
            articlePath,
            articleHash,
            readOrd: ord,
            pointer: '',
            isNew: false,
            followed: false,
            partial: true,
          });
        }
      } else if (kbReads.length > 1) {
        // A multi-file read stores no pointers; each article counts as one partial read.
        for (const a of kbReads) {
          pushPointer({
            articlePath: truncateChangedPath(a.key),
            articleHash:
              fileInfoOf(a.key, snapshotFiles, external)?.hash ?? null,
            readOrd: ord,
            pointer: '',
            isNew: false,
            followed: false,
            partial: true,
          });
        }
      }

      // Code events (DD-5) and the ordered sequence (DD-1a).
      const eventIds = new Set<string>();
      for (const access of accesses) {
        const op = eventOp(access.op);
        const kb = isKbArticle(access, snapshotFiles, external);
        const pattern = cutPattern(access.pattern);
        const range = access.range;
        const keepCode = isKeptCodePath(access.key);
        // DD-5: every access except `.md` files of the snapshot (no snapshot → every access).
        const inSnapshotMd = hasListing(access, snapshotFiles) && kb;
        if (!inSnapshotMd && keepCode) {
          const eventId = `${op}\0${access.key}`;
          if (!eventIds.has(eventId)) {
            eventIds.add(eventId);
            if (events.length >= OKF_EVENT_CAP_PER_NODE) truncated = true;
            else {
              events.push({
                ord,
                op,
                path: access.key,
                rangeFrom: range?.from ?? null,
                rangeTo: range?.to ?? null,
                pattern,
              });
            }
          }
        }
        if (kb || keepCode) {
          const item: OkfSeqItem = {
            ord,
            op: kb ? (`kb_${op}` as const) : op,
            path: kb ? truncateChangedPath(access.key) : access.key,
          };
          if (range !== null) {
            item.offset = range.from;
            if (range.to !== null) item.limit = range.to - range.from + 1;
          }
          if (pattern !== null) item.pattern = pattern;
          if (kb && access.op === 'read' && newPointers !== null) {
            item.newPointers = [];
            seqNewPointers.set(item, newPointers);
          }
          if (op === 'search') item.hit = hit;
          seq.push(item);
        }
      }

      // Followed (DD-9): remember the last call that touched each path or anything under it.
      for (const access of accesses) {
        for (const p of pathAndAncestors(access.key)) lastTouch.set(p, ord);
      }
    }
  }

  // Pass 3: which pointers the node's earlier text already named (DD-9).
  if (readsPriorText) {
    findNewPointers(pending, nodeTextPieces(entries, isSubagentLog)).forEach(
      (isNew, i) => {
        pending[i].isNew = isNew;
      },
    );
  }

  // DD-P5: choose each span's pointer and its followed flag now that every touch is known.
  const isKnown = (c: string): boolean =>
    fileInfoOf(c, snapshotFiles, external) !== undefined || lastTouch.has(c);
  for (const p of pending) {
    p.chosen = p.candidates.find(isKnown) ?? p.fallback;
    if (p.row === null) continue;
    p.row.pointer = p.chosen;
    p.row.isNew = p.isNew;
    p.row.followed = p.candidates.some(
      (c) => (lastTouch.get(c) ?? -1) > p.readOrd,
    );
  }
  // Two spans of one read can resolve to the same pointer: keep the first row (unique key).
  const byKey = new Map<string, OkfPointerRow>();
  const storedPointers: OkfPointerRow[] = [];
  for (const row of pointers) {
    const key = `${row.readOrd}\0${row.articlePath}\0${row.pointer}`;
    const first = byKey.get(key);
    if (first === undefined) {
      byKey.set(key, row);
      storedPointers.push(row);
      continue;
    }
    first.isNew = first.isNew || row.isNew;
    first.followed = first.followed || row.followed;
  }
  for (const [item, spans] of seqNewPointers) {
    item.newPointers = [
      ...new Set(spans.filter((p) => p.isNew).map((p) => p.chosen)),
    ];
  }

  return {
    access: [...rows.values()],
    events,
    pointers: storedPointers,
    seq,
    truncated,
  };
}

/**
 * The `access` and `truncated` parts of {@link extractOkfDetail}, without the pass over the node's
 * earlier text that only the pointers need.
 */
export function extractOkfAccessOnly(
  entries: LineSource,
  roots: readonly (string | null | undefined)[],
  parsers: ShellParsers,
  options: ExtractOkfAccessOptions = {},
): OkfNodeAccess {
  const { access, truncated } = extractDetail(
    entries,
    roots,
    parsers,
    options,
    false,
  );
  return { access, truncated };
}

/** The access rows of {@link extractOkfAccessOnly}. */
export function extractOkfAccess(
  entries: LineSource,
  roots: readonly (string | null | undefined)[],
  parsers: ShellParsers,
  options: ExtractOkfAccessOptions = {},
): OkfAccessRow[] {
  return extractOkfAccessOnly(entries, roots, parsers, options).access;
}
