/**
 * Shared display helpers of the secret audit views (repo Secrets tab, Settings › Secret files,
 * team Secret patterns, the session Secrets tab): severity chips, the sub-tab URL param and the
 * link to a finding's transcript line. No secret value ever reaches these helpers — only masks,
 * rule ids, sources and value-free locations.
 */
import { useSearchParams } from 'react-router-dom';
import { routes } from '../../../hooks/useHashRoute';
import type { SecretSeverity } from '../../../../models/secrets';

export const SECRET_SEVERITIES: readonly SecretSeverity[] = [
  'critical',
  'high',
  'medium',
  'low',
  'info',
];

/** Pale status chips (ui-principles: failure = red, attention = amber, neutral = slate). */
const SEVERITY_CLASS: Record<string, string> = {
  critical: 'bg-red-50 text-red-700 ring-1 ring-red-200',
  high: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200',
  medium: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  low: 'bg-slate-50 text-slate-700 ring-1 ring-slate-200',
  info: 'bg-sky-50 text-sky-700 ring-1 ring-sky-100',
};

export function severityClass(severity: string): string {
  return SEVERITY_CLASS[severity] ?? SEVERITY_CLASS.low;
}

/** `into:*` (the value left Claude Code) is red, `out-of:*` amber, anything else neutral. */
export function sourceClass(source: string): string {
  if (source.startsWith('into:'))
    return 'bg-red-50 text-red-700 ring-1 ring-red-100';
  if (source.startsWith('out-of:'))
    return 'bg-amber-50 text-amber-800 ring-1 ring-amber-100';
  return 'bg-slate-50 text-slate-700 ring-1 ring-slate-200';
}

/** Repo Secrets sub-tabs, in bar order, mirrored into the `stab` URL param. */
export const SECRET_SUB_TABS = ['findings', 'ok', 'key-files'] as const;
export type SecretSubTab = (typeof SECRET_SUB_TABS)[number];

export function parseSecretSubTab(raw: string | null): SecretSubTab {
  return raw !== null && (SECRET_SUB_TABS as readonly string[]).includes(raw)
    ? (raw as SecretSubTab)
    : 'findings';
}

/**
 * URL-backed sub-tab of the repo Secrets tab (`stab`, the param Settings uses for its own
 * sub-tabs; only one of the two main tabs is open at a time). The default is dropped from the URL.
 */
export function useSecretSubTab(): {
  subTab: SecretSubTab;
  setSubTab: (next: SecretSubTab) => void;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  const subTab = parseSecretSubTab(searchParams.get('stab'));
  function setSubTab(next: SecretSubTab) {
    const params = new URLSearchParams(searchParams);
    if (next === 'findings') params.delete('stab');
    else params.set('stab', next);
    setSearchParams(params, { replace: true });
  }
  return { subTab, setSubTab };
}

/** The URL param naming a finding's transcript line: `<logId>:<line>` (read by the Logs tab). */
export const SECRET_LINE_PARAM = 'sline';

/**
 * Link to the session Logs tab at a finding's line: `tu` (the existing tool-call deep link)
 * when the finding is in a tool call, and always `sline=<logId>:<line>`.
 */
export function secretLineHref(
  repoId: number,
  teamId: number | undefined,
  target: {
    sessionId: string;
    logId: number;
    line: number;
    toolUseId?: string | null;
  },
): string {
  const q = new URLSearchParams();
  q.set('session', target.sessionId);
  q.set('tab', 'logs');
  if (target.toolUseId) q.set('tu', target.toolUseId);
  q.set(SECRET_LINE_PARAM, `${target.logId}:${target.line}`);
  const base =
    teamId !== undefined
      ? routes.teamRepo(teamId, repoId)
      : routes.repo(repoId);
  return `${base}?${q.toString()}`;
}

/** Link to the repo Secrets tab, optionally at a sub-tab (`ok` = Marked OK). */
export function repoSecretsHref(
  repoId: number,
  teamId: number | undefined,
  subTab: SecretSubTab = 'findings',
): string {
  const base =
    teamId !== undefined
      ? routes.teamRepo(teamId, repoId)
      : routes.repo(repoId);
  const q = new URLSearchParams();
  q.set('mtab', 'secrets');
  if (subTab !== 'findings') q.set('stab', subTab);
  return `${base}?${q.toString()}`;
}

/** The `sline` value of a finding: `<logId>:<line>`. */
export function secretLineKey(f: { logId: number; line: number }): string {
  return `${f.logId}:${f.line}`;
}

/** The MCP tool of a finding: the last `__` part of `mcp__<server>__<tool>`. */
export function mcpToolOf(toolName: string | null): string {
  if (!toolName) return '';
  return toolName.split('__').pop() ?? toolName;
}

/** Link to a session of this repository (its default tab). */
export function sessionHref(
  repoId: number,
  teamId: number | undefined,
  sessionId: string,
): string {
  const base =
    teamId !== undefined
      ? routes.teamRepo(teamId, repoId)
      : routes.repo(repoId);
  return `${base}?session=${encodeURIComponent(sessionId)}`;
}

/** First 4 chars of a session id, as the wireframes show it (`a91f…`). */
export function shortSessionId(sessionId: string): string {
  return sessionId.length > 6 ? `${sessionId.slice(0, 4)}…` : sessionId;
}

/** `YYYY-MM-DD HH:mm` in local time, `—` when unknown. */
export function formatSecretTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Query keys of the secret audit, so every mutation invalidates the same set. */
export const secretQueryKeys = {
  all: ['secrets'] as const,
  report: (repoId: number, teamId?: number) =>
    ['secrets', 'report', repoId, teamId ?? null] as const,
  keyFiles: (repoId: number, teamId?: number) =>
    ['secrets', 'key-files', repoId, teamId ?? null] as const,
  okMarks: (repoId: number, teamId?: number) =>
    ['secrets', 'ok-marks', repoId, teamId ?? null] as const,
  secretFiles: (repoId: number, teamId?: number) =>
    ['secrets', 'secret-files', repoId, teamId ?? null] as const,
  session: (sessionId: string) => ['secrets', 'session', sessionId] as const,
  teamAggregates: (teamId: number) =>
    ['secrets', 'team-aggregates', teamId] as const,
  teamPatterns: (teamId: number) =>
    ['secrets', 'team-patterns', teamId] as const,
};
