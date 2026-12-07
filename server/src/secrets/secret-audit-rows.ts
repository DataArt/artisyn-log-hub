/**
 * Row mapping and grouping of the secret audit read routes (KB `secret-audit.md` › API): pure
 * functions over the rows the SQL returns, so the services stay thin.
 */
import type {
  FirstSeenElsewhere,
  KeyFileRow,
  SessionLabel,
  SecretOccurrence,
  SecretReportResponse,
  SecretReportSecret,
} from './secret-audit.types';
import { SECRET_ID_LENGTH } from './secret-mask';
import { redactCommand } from './transcript-fields';
import type { SecretValueContext } from './secret-types';
import { keyFileLevel, type RepoExposure } from './repo-visibility';

/** One `secret_findings` row as the read queries select it. */
export interface FindingRow {
  id: number | string;
  log_id: number | string;
  occurrence_key: string;
  rule_id: string;
  category: string;
  severity: string;
  source: string;
  tool_name: string | null;
  mcp_server: string | null;
  tool_use_id: string | null;
  message_id: string | null;
  line: number | string;
  occurred_at: Date | string | null;
  location: string | null;
  file_path: string | null;
  mask: string;
  fingerprint: string | null;
  context: SecretValueContext | null;
  root_id: number | string;
  root_sid: string;
  ok: boolean;
  seen_again?: boolean | null;
  /** The root session's label, as the Sessions list shows it (its artisyn log). */
  session_title?: string | null;
  session_branch?: string | null;
  session_start?: Date | string | null;
  /** The finding is in a sub-agent transcript of the root session. */
  sub_agent?: boolean | null;
  agent_session_id?: string | null;
  agent_description?: string | null;
  agent_phase?: string | null;
  agent_start?: Date | string | null;
  first_seen_elsewhere?: FirstSeenElsewhere | null;
  /** A key file of another repository already marked OK there (that repository's folder). */
  ok_elsewhere?: string | null;
}

/**
 * A session title (its first prompt) for a secret audit answer: long high-entropy tokens and
 * every value the synchronous detectors find are replaced, since a first prompt can carry the very
 * secret the finding is about (AC-5: no value in any secret API answer).
 */
export function sessionTitleOf(
  title: string | null | undefined,
): string | null {
  return title == null ? null : redactCommand(title);
}

/** The session label of a finding row (`SessionLabel`). */
export function sessionLabelOf(r: FindingRow): SessionLabel {
  return {
    title: sessionTitleOf(r.session_title),
    branch: r.session_branch ?? null,
    startedAt: isoOrNull(r.session_start),
    subAgent: r.sub_agent === true,
    agent:
      r.sub_agent === true
        ? {
            sessionId: r.agent_session_id ?? '',
            description: r.agent_description ?? null,
            phase: r.agent_phase ?? null,
            startedAt: isoOrNull(r.agent_start),
          }
        : null,
  };
}

const SEVERITY_RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export function severityRank(severity: string): number {
  return SEVERITY_RANK[severity] ?? 0;
}

export function isoOrNull(
  value: Date | string | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function secretIdOfFingerprint(fp: string | null): string | null {
  if (fp === null) return null;
  const trimmed = fp.trim();
  return trimmed === '' ? null : trimmed.slice(0, SECRET_ID_LENGTH);
}

export function toOccurrence(r: FindingRow): SecretOccurrence {
  return {
    findingKey: r.occurrence_key,
    sessionId: r.root_sid,
    logId: Number(r.log_id),
    line: Number(r.line),
    messageId: r.message_id,
    toolUseId: r.tool_use_id,
    toolName: r.tool_name,
    mcpServer: r.mcp_server,
    source: r.source,
    severity: r.severity,
    location: r.location,
    context: r.context ?? null,
    filePath: r.file_path,
    at: isoOrNull(r.occurred_at),
    ok: r.ok === true,
    seenAgain: r.seen_again === true,
    session: sessionLabelOf(r),
    firstSeenElsewhere:
      r.seen_again === true ? (r.first_seen_elsewhere ?? null) : null,
    ...(r.ok_elsewhere ? { okElsewhere: r.ok_elsewhere } : {}),
  };
}

/** Oldest first: time (unknown last), then session, transcript, line, id. */
export function compareFindings(a: FindingRow, b: FindingRow): number {
  const ta = isoOrNull(a.occurred_at);
  const tb = isoOrNull(b.occurred_at);
  if (ta !== tb) {
    if (ta === null) return 1;
    if (tb === null) return -1;
    return ta < tb ? -1 : 1;
  }
  if (a.root_sid !== b.root_sid) return a.root_sid < b.root_sid ? -1 : 1;
  const byLog = Number(a.log_id) - Number(b.log_id);
  if (byLog !== 0) return byLog;
  const byLine = Number(a.line) - Number(b.line);
  if (byLine !== 0) return byLine;
  return Number(a.id) - Number(b.id);
}

/**
 * Groups the caller's findings (key files excluded) into report secrets: one per fingerprint,
 * and one per (rule, path) for a finding with no value. Only groups with an open occurrence are
 * returned; `others` is filled in by the caller.
 */
export function groupReportSecrets(
  rows: readonly FindingRow[],
): SecretReportSecret[] {
  const groups = new Map<string, FindingRow[]>();
  for (const r of [...rows].sort(compareFindings)) {
    const key =
      r.fingerprint !== null && r.fingerprint.trim() !== ''
        ? `fp:${r.fingerprint.trim()}`
        : `path:${r.rule_id}\u0000${r.file_path ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  const out: SecretReportSecret[] = [];
  for (const list of groups.values()) {
    if (!list.some((r) => r.ok !== true)) continue;
    const origin = list[0];
    let top = origin;
    for (const r of list) {
      if (severityRank(r.severity) > severityRank(top.severity)) top = r;
    }
    const sources: string[] = [];
    for (const r of list)
      if (!sources.includes(r.source)) sources.push(r.source);
    out.push({
      secretId: secretIdOfFingerprint(origin.fingerprint),
      ruleId: origin.rule_id,
      category: origin.category,
      severity: top.severity,
      mask: origin.mask,
      context: origin.context ?? null,
      origin: {
        source: origin.source,
        sessionId: origin.root_sid,
        line: Number(origin.line),
        at: isoOrNull(origin.occurred_at),
      },
      sources,
      occurrences: list.map(toOccurrence),
      others: { people: 0, sessions: 0 },
    });
  }
  // Most severe first, then most occurrences, then oldest origin.
  return out.sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      b.occurrences.length - a.occurrences.length ||
      (a.origin.at ?? '￿').localeCompare(b.origin.at ?? '￿'),
  );
}

/** The report tiles: counts of open findings (key files excluded). */
export function reportTiles(
  rows: readonly FindingRow[],
): SecretReportResponse['tiles'] {
  const tiles = {
    critical: 0,
    sentIntoTool: 0,
    outOfTool: 0,
    keyword: 0,
    info: 0,
  };
  for (const r of rows) {
    if (r.ok === true) continue;
    if (r.severity === 'critical') tiles.critical++;
    if (r.source.startsWith('into:')) tiles.sentIntoTool++;
    if (r.source.startsWith('out-of:')) tiles.outOfTool++;
    if (r.category === 'keyword') tiles.keyword++;
    if (r.severity === 'info') tiles.info++;
  }
  return tiles;
}

/** Key-file findings grouped per repository directory and path, in path order. */
export function groupKeyFiles(
  rows: readonly FindingRow[],
  repo: RepoExposure,
  /** Exposure of the repository each `repoDir` maps to (`matchOtherRepo`), when known. */
  otherRepos: ReadonlyMap<string, RepoExposure> = new Map(),
): KeyFileRow[] {
  const groups = new Map<string, FindingRow[]>();
  for (const r of [...rows].sort(compareFindings)) {
    const key = `${r.context?.repoDir ?? ''}\u0000${r.file_path ?? ''}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  const out: KeyFileRow[] = [];
  for (const list of groups.values()) {
    const path = list[0].file_path ?? '';
    const context = list[0].context ?? null;
    const { level, severity } = keyFileLevel(
      context,
      repo,
      context?.repoDir ? (otherRepos.get(context.repoDir) ?? null) : null,
    );
    const first = list[0];
    const last = list[list.length - 1];
    const open = list.filter((r) => r.ok !== true);
    const target = open.length > 0 ? open[open.length - 1] : last;
    out.push({
      path,
      status: last.location ?? '',
      looksLike: last.mask,
      firstSeen: {
        sessionId: first.root_sid,
        at: isoOrNull(first.occurred_at),
        session: sessionLabelOf(first),
      },
      stillInGitIn: {
        sessionId: last.root_sid,
        at: isoOrNull(last.occurred_at),
        session: sessionLabelOf(last),
      },
      sessions: new Set(list.map((r) => String(r.root_id))).size,
      ok: open.length === 0,
      findingKey: target.occurrence_key,
      ...(first.ok_elsewhere ? { okElsewhere: first.ok_elsewhere } : {}),
      repoDir: context?.repoDir ?? null,
      certBundle: context?.certBundle === true,
      level,
      severity,
    });
  }
  return out.sort(
    (a, b) =>
      severityRank(b.severity) - severityRank(a.severity) ||
      a.path.localeCompare(b.path),
  );
}
