// FR-23 (docs/tasks/todo/2026-12-04-public-deploy-hardening): a read-side projection that strips
// the bodies of a session owner's personal harness files for every viewer who is not that owner.
// Stored data is never changed — the owner still reads everything, and the projection covers
// sessions uploaded by old hooks (full bodies, and the pre-2.22.0 synthetic lines) as well as the
// metadata-only shape newer hooks send (an already-empty `body` stays empty).
//
// Personal ("FR-23 categories"):
// - skills, commands and workflows of source `user`, `plugin` or `org-synced`, and project-source
//   skills or agents whose `gitStatus` says they are not in the repository (`untracked`, `ignored`,
//   `outside-repo`) — `body` becomes `''`;
// - system-context files (rules, CLAUDE.md) unless `gitStatus` is `tracked` — `content` is
//   dropped. An absent `gitStatus` (old hooks, no git answer) is treated as untracked: fail closed;
// - MCP servers with `configSource: 'user'` — `command`, `args` and `url` are emptied (they can
//   carry tokens and local paths); name, source, connection state and tool list stay;
// - `denyReadRules` entries (hook 3.6.0) of source `user` or `local` — dropped, only `project`
//   entries stay.
// Names, descriptions, paths, sizes and hashes stay: they are the metadata the views show.
import type { HarnessSnapshotBody } from './harness-snapshot';

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as AnyRecord)
    : null;
}

const PERSONAL_SKILL_SOURCES = new Set(['user', 'plugin', 'org-synced']);
const NOT_IN_REPO_STATUSES = new Set(['untracked', 'ignored', 'outside-repo']);

/**
 * True when the viewer may see the bodies: only the session owner. `ownerUserId` undefined
 * (no artisyn log found) counts as "not the owner".
 */
export function viewerIsSessionOwner(
  viewerUserId: number,
  ownerUserId: number | null | undefined,
): boolean {
  return ownerUserId !== undefined && ownerUserId !== null
    ? ownerUserId === viewerUserId
    : false;
}

function stripSkillOrAgent(entry: unknown): unknown {
  const rec = asRecord(entry);
  if (rec === null) return entry;
  const source = rec['source'];
  const gitStatus = rec['gitStatus'];
  const personal =
    (typeof source === 'string' && PERSONAL_SKILL_SOURCES.has(source)) ||
    (typeof gitStatus === 'string' && NOT_IN_REPO_STATUSES.has(gitStatus));
  if (!personal || rec['body'] === undefined || rec['body'] === '') {
    return entry;
  }
  return { ...rec, body: '' };
}

function stripContextFile(file: unknown): unknown {
  const rec = asRecord(file);
  if (rec === null || !('content' in rec)) return file;
  if (rec['gitStatus'] === 'tracked') return file;
  const out = { ...rec };
  delete out['content'];
  return out;
}

function stripMcpServer(server: unknown): unknown {
  const rec = asRecord(server);
  if (rec === null || rec['configSource'] !== 'user') return server;
  const out: AnyRecord = { ...rec };
  // Keep each field's type: the snapshot sends `args` as an array, old hooks as a string.
  if ('command' in out) out['command'] = '';
  if ('args' in out) out['args'] = Array.isArray(out['args']) ? [] : '';
  delete out['url'];
  return out;
}

function mapArray(v: unknown, fn: (x: unknown) => unknown): unknown {
  return Array.isArray(v) ? v.map(fn) : v;
}

/** `{totalBytes, files[]}` (snapshot `systemContext`, legacy `claudeMd`). */
function stripContextBlock(v: unknown): unknown {
  const rec = asRecord(v);
  if (rec === null) return v;
  return { ...rec, files: mapArray(rec['files'], stripContextFile) };
}

/**
 * 2026-12-06 transcript-secret-audit (hook 3.6.0 `denyReadRules`): only the `project` entries
 * stay; `user` and `local` entries come from the owner's personal settings files and may hold
 * absolute local paths. An absent field stays absent.
 */
function stripDenyReadRules(v: unknown): unknown {
  if (!Array.isArray(v)) return v;
  return v.filter((entry) => asRecord(entry)?.['source'] === 'project');
}

/** Works on a snapshot body with or without its `type` discriminant. */
function stripSnapshotRecord(rec: AnyRecord): AnyRecord {
  const out: AnyRecord = {
    ...rec,
    skills: mapArray(rec['skills'], stripSkillOrAgent),
    agents: mapArray(rec['agents'], stripSkillOrAgent),
    mcpServers: mapArray(rec['mcpServers'], stripMcpServer),
    systemContext: stripContextBlock(rec['systemContext']),
  };
  if ('denyReadRules' in rec) {
    out['denyReadRules'] = stripDenyReadRules(rec['denyReadRules']);
  }
  return out;
}

/** The stored harness snapshot as one viewer may see it. */
export function projectHarnessSnapshotForViewer(
  body: HarnessSnapshotBody | null,
  isOwner: boolean,
): HarnessSnapshotBody | null {
  if (body === null || isOwner) return body;
  return stripSnapshotRecord(
    body as unknown as AnyRecord,
  ) as unknown as HarnessSnapshotBody;
}

/**
 * One line of an artisyn log as a non-owner may see it: the full `harness-snapshot` line and the
 * pre-2.22.0 synthetic `skill-definitions`, `agent-definitions`, `mcp-config` and
 * `system-context` lines are stripped; every other line is returned as is (same reference).
 */
export function stripArtisynLine(line: unknown): unknown {
  const rec = asRecord(line);
  if (rec === null) return line;
  switch (rec['type']) {
    case 'harness-snapshot':
      return stripSnapshotRecord(rec);
    case 'skill-definitions':
      return { ...rec, skills: mapArray(rec['skills'], stripSkillOrAgent) };
    case 'agent-definitions':
      return { ...rec, agents: mapArray(rec['agents'], stripSkillOrAgent) };
    case 'mcp-config':
      return { ...rec, servers: mapArray(rec['servers'], stripMcpServer) };
    case 'system-context':
      return { ...rec, claudeMd: stripContextBlock(rec['claudeMd']) };
    default:
      return line;
  }
}

/** Line types {@link stripArtisynLine} rewrites; a body naming none of them is left untouched. */
const STRIPPED_LINE_MARKERS = [
  'harness-snapshot',
  'skill-definitions',
  'agent-definitions',
  'mcp-config',
  'system-context',
];

/**
 * An artisyn body (a JSON array as text) as a non-owner may see it. A body that cannot contain a
 * stripped line is returned byte-identical without parsing; otherwise it is parsed, projected
 * line by line and re-serialized. Text that is not a JSON array is returned as is.
 */
export function stripArtisynBodyText(text: string): string {
  if (!STRIPPED_LINE_MARKERS.some((m) => text.includes(m))) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return text;
  }
  if (!Array.isArray(parsed)) return text;
  return JSON.stringify(parsed.map(stripArtisynLine));
}
