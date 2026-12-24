/**
 * Repository visibility and key-file levels of the secret audit (algorithm doc
 * `secret-detection.md` rule 10). Pure: which public API endpoint tells whether a repository is
 * public, how its anonymous answer reads, and how loud a key file in git is for a repository.
 * The background probe that calls the endpoint is `RepoVisibilityService`.
 */
import { isLocalRepoIdentity } from '../logs/local-repo-identity';
import type { SecretSeverity, SecretValueContext } from './secret-types';

export type RepoVisibility = 'public' | 'private' | 'unknown';
export type ProbeHost = 'github' | 'gitlab' | 'bitbucket';

/** Why a probe gave its answer; shown next to "visibility: unknown". */
export type ProbeReason =
  | 'public'
  | 'private'
  | 'not-found'
  | 'rate-limited'
  | 'server-error'
  | 'redirect'
  | 'unexpected'
  | 'timeout'
  | 'offline'
  | 'pending';

export interface ProbeTarget {
  host: ProbeHost;
  /** The anonymous HTTPS GET that answers the question. */
  endpoint: string;
}

const SEGMENT = /^[A-Za-z0-9._-]{1,100}$/;

/**
 * The public API endpoint for a repository on github.com, gitlab.com or bitbucket.org, or null
 * (another host, a local repository, a malformed URL). `repoUrl` is a normalized `repo_url`.
 */
export function visibilityProbeTarget(repoUrl: string): ProbeTarget | null {
  if (isLocalRepoIdentity(repoUrl)) return null;
  let url: URL;
  try {
    url = new URL(repoUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const parts = url.pathname
    .replace(/\.git$/, '')
    .split('/')
    .filter((p) => p.length > 0);
  if (parts.length < 2 || !parts.every((p) => SEGMENT.test(p))) return null;
  const host = url.hostname.toLowerCase();
  if (host === 'github.com' && parts.length === 2) {
    return {
      host: 'github',
      endpoint: `https://api.github.com/repos/${parts[0]}/${parts[1]}`,
    };
  }
  if (host === 'gitlab.com') {
    return {
      host: 'gitlab',
      endpoint: `https://gitlab.com/api/v4/projects/${encodeURIComponent(parts.join('/'))}`,
    };
  }
  if (host === 'bitbucket.org' && parts.length === 2) {
    return {
      host: 'bitbucket',
      endpoint: `https://api.bitbucket.org/2.0/repositories/${parts[0]}/${parts[1]}`,
    };
  }
  return null;
}

/** What the probe saw: an HTTP answer, or a failure class. Never a body beyond the JSON flag. */
export type ProbeResponse =
  | { status: number; body?: unknown }
  | { error: 'timeout' | 'offline' };

export interface ProbeResult {
  visibility: RepoVisibility;
  reason: ProbeReason;
}

function flag(body: unknown, key: string): boolean | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const v = (body as Record<string, unknown>)[key];
  return typeof v === 'boolean' ? v : undefined;
}

/**
 * Reads an anonymous answer: 200 with the host's private flag false (GitHub `private`, Bitbucket
 * `is_private`; GitLab answers anonymous callers only for public projects) → public; the flag true
 * or 404 → private; anything else (403 / 429 rate limit, 5xx, a redirect, a timeout, no network,
 * an unexpected body) → unknown with its reason.
 */
export function visibilityFromResponse(
  host: ProbeHost,
  res: ProbeResponse,
): ProbeResult {
  if ('error' in res) return { visibility: 'unknown', reason: res.error };
  const { status } = res;
  if (status === 404) return { visibility: 'private', reason: 'not-found' };
  if (status === 403 || status === 429)
    return { visibility: 'unknown', reason: 'rate-limited' };
  if (status >= 500) return { visibility: 'unknown', reason: 'server-error' };
  if (status >= 300 && status < 400)
    return { visibility: 'unknown', reason: 'redirect' };
  if (status !== 200) return { visibility: 'unknown', reason: 'unexpected' };
  if (host === 'gitlab') return { visibility: 'public', reason: 'public' };
  const isPrivate =
    host === 'github'
      ? flag(res.body, 'private')
      : flag(res.body, 'is_private');
  if (isPrivate === false) return { visibility: 'public', reason: 'public' };
  if (isPrivate === true) return { visibility: 'private', reason: 'private' };
  return { visibility: 'unknown', reason: 'unexpected' };
}

/** Whether others can see a repository. */
export interface RepoExposure {
  /** `local`: a repository without a remote, known by its path. `remote`: one with a git remote. */
  kind: 'local' | 'remote';
  /** Host, owner and name of a remote repository, or the folder name of a local one. */
  display: string;
  /** Whether anyone can read it. Null when unknown; false for a local one. */
  isPublic: boolean | null;
  /**
   * Where `isPublic` comes from: `manual` was set by the owner in the UI and wins, `probe` is the
   * server's own check. Null when it is unknown, and for a local repository.
   */
  source: 'manual' | 'probe' | null;
  /**
   * The server's latest check, an anonymous request to github.com, gitlab.com or bitbucket.org.
   * Null for another host, for a local repository, and when none was made.
   */
  probe: {
    /** Result of the check. `private` also when the host says that there is no such repository. */
    visibility: RepoVisibility;
    /**
     * What the check saw: `public`, `private`, `not-found`; or why the result is unknown, such as
     * `rate-limited`, `timeout`, `offline`, or `pending` when it has not run yet.
     */
    reason: ProbeReason;
    /** Time of the check, ISO 8601. Null when it has not run yet. */
    checkedAt: string | null;
  } | null;
}

/** Combines the repository URL, the owner's manual setting and the cached probe. */
export function repoExposureOf(
  repoUrl: string,
  manual: boolean | null,
  probe: RepoExposure['probe'],
): RepoExposure {
  if (isLocalRepoIdentity(repoUrl)) {
    const folder = repoUrl.replace(/\/+$/, '').split('/').pop() ?? repoUrl;
    return {
      kind: 'local',
      display: folder,
      isPublic: false,
      source: null,
      probe: null,
    };
  }
  const display = repoUrl.replace(/^[a-z]+:\/\//i, '');
  if (manual !== null)
    return {
      kind: 'remote',
      display,
      isPublic: manual,
      source: 'manual',
      probe,
    };
  if (probe && probe.visibility !== 'unknown')
    return {
      kind: 'remote',
      display,
      isPublic: probe.visibility === 'public',
      source: 'probe',
      probe,
    };
  return { kind: 'remote', display, isPublic: null, source: null, probe };
}

/** How loud a key file is (owner's levels). */
export type KeyFileLevel =
  | 'cert-bundle'
  | 'other-repo'
  | 'other-repo-local'
  | 'local'
  | 'remote'
  | 'public';

/**
 * The level and severity of a key file in git, at read time: a certificate bundle `low`; another
 * repository's git status `high` (its remote is unknown); a local-only repository `low`; a
 * repository with a remote `critical`, and `public` when it is known to be public.
 */
export function keyFileLevel(
  context: Pick<SecretValueContext, 'certBundle' | 'repoDir'> | null,
  repo: Pick<RepoExposure, 'kind' | 'isPublic'>,
  /** The repository Log Hub knows for `context.repoDir`, when exactly one matches. */
  otherRepo: Pick<RepoExposure, 'kind'> | null = null,
): { level: KeyFileLevel; severity: SecretSeverity } {
  if (context?.certBundle) return { level: 'cert-bundle', severity: 'low' };
  if (context?.repoDir)
    return otherRepo?.kind === 'local'
      ? { level: 'other-repo-local', severity: 'low' }
      : { level: 'other-repo', severity: 'high' };
  if (repo.kind === 'local') return { level: 'local', severity: 'low' };
  if (repo.isPublic === true) return { level: 'public', severity: 'critical' };
  return { level: 'remote', severity: 'critical' };
}

/**
 * The repository a key file's `repoDir` (another repository's folder name) belongs to: among
 * the owner's repositories, the one local-path identity whose last path segment is `repoDir`
 * (case-insensitive); null when none or more than one match (then the level stays `other-repo`).
 * A remote repository cannot be matched by a folder name.
 */
export function matchOtherRepo(
  repoDir: string,
  ownerRepoUrls: readonly string[],
): string | null {
  const want = repoDir.toLowerCase();
  const hits = ownerRepoUrls.filter(
    (u) =>
      isLocalRepoIdentity(u) &&
      (u.replace(/\/+$/, '').split('/').pop() ?? '').toLowerCase() === want,
  );
  return hits.length === 1 ? hits[0] : null;
}

/** The loudest of several exposures (a session linked to more than one repository). */
export function worstExposure(
  list: readonly RepoExposure[],
): RepoExposure | null {
  const rank = (e: RepoExposure) =>
    e.kind === 'local' ? 0 : e.isPublic === true ? 2 : 1;
  let worst: RepoExposure | null = null;
  for (const e of list) if (worst === null || rank(e) > rank(worst)) worst = e;
  return worst;
}

/** Re-check of a definite answer (public / private), in minutes. */
export const VISIBILITY_RECHECK_MINUTES = 24 * 60;
/** Retries after consecutive failed checks: 10 min, 1 h, 6 h, then 24 h. */
export const VISIBILITY_RETRY_MINUTES: readonly number[] = [10, 60, 360, 1440];

/**
 * Minutes until the next check of a repository: 24 h after a definite answer; after an
 * `unknown` one, by the number of consecutive failures including this one (1 → 10 min,
 * 2 → 1 h, 3 → 6 h, then 24 h).
 */
export function nextCheckDelayMinutes(
  visibility: RepoVisibility,
  failures: number,
): number {
  if (visibility !== 'unknown') return VISIBILITY_RECHECK_MINUTES;
  const i =
    Math.min(Math.max(failures, 1), VISIBILITY_RETRY_MINUTES.length) - 1;
  return VISIBILITY_RETRY_MINUTES[i];
}
