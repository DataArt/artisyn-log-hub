/**
 * Pure display helpers of the secret audit for key files in git (by level: certificate bundle,
 * another repository, local-only, remote, public), repository visibility and decoded JWT claims.
 * No value ever reaches them — paths, levels, visibility answers and decoded claims only.
 */
import type {
  KeyFileLevel,
  RepoExposure,
  SecretJwtContext,
} from '../../../../models/secrets';
import { GIT_STATUS_WORDS, gitStatusOrigin } from './secret-rule-info';

/** Last segment of a `/` or `\` path. */
function lastSegment(path: string): string {
  const parts = path.split(/[\\/]+/).filter((p) => p.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

const REASON_TEXT: Record<string, string> = {
  timeout: 'check timed out — offline?',
  offline: 'check failed — offline?',
  'rate-limited': 'the host refused the check (rate limit)',
  'server-error': 'the host answered with an error',
  redirect: 'the host gave an unexpected answer',
  unexpected: 'the host gave an unexpected answer',
  pending: 'not checked yet',
  'not-found': 'not visible without signing in',
  public: 'checked anonymously',
  private: 'checked anonymously',
};

/** "public (set by hand)", "private (checked anonymously)", "unknown (check failed — offline?)". */
export function visibilityText(repo: RepoExposure): string {
  if (repo.kind === 'local') return 'local repository only (no remote)';
  const word =
    repo.isPublic === true
      ? 'public'
      : repo.isPublic === false
        ? 'private'
        : 'unknown';
  if (repo.source === 'manual') return `${word} (set by hand)`;
  if (repo.probe === null)
    return `${word} (not checked automatically — only github.com, gitlab.com and bitbucket.org are)`;
  return `${word} (${REASON_TEXT[repo.probe.reason] ?? repo.probe.reason})`;
}

const UNSTAGE = (path: string) =>
  `Unstage it (\`git rm --cached ${path}\`), add it to .gitignore`;

/** What {@link keyFileSentence} knows about one key file. */
export interface KeyFileFacts {
  /** Repo-relative path as git printed it (no local directory). */
  path: string;
  /** git status letters (`A`, `M`, `AM`, `R`), when known. */
  status?: string | null;
  /** The finding's source: where the git status came from. */
  source?: string | null;
  level?: KeyFileLevel | null;
  repo?: RepoExposure | null;
  repoDir?: string | null;
}

/**
 * The diagnosis of a key file in git: what it is (with the status letters in words), where the
 * git status came from, and how loud it is for this repository (its read-time level), then what
 * to do. Code spans are in backticks.
 */
export function keyFileSentence(k: KeyFileFacts): string {
  const { path, level, repo } = k;
  const status = k.status ? GIT_STATUS_WORDS[k.status] : undefined;
  const seen =
    k.source !== undefined ? ` — seen in ${gitStatusOrigin(k.source)}` : '';
  const head =
    level === 'cert-bundle'
      ? `File \`${lastSegment(path)}\` has a key-like name but is probably a public certificate bundle${status ? ` (${status})` : ''}${seen}.`
      : `Key file \`${path}\` is in git${status ? ` (${status})` : ''}${seen}.`;
  switch (level) {
    case 'cert-bundle':
      return `${head} → Check it; mark it OK if it holds no private key.`;
    case 'other-repo':
      return `${head} That git status is of another repository (\`${k.repoDir ?? 'unknown'}\`), not this one. → ${UNSTAGE(path)} there, rotate the key if it was pushed.`;
    case 'other-repo-local':
      return `${head} The file belongs to \`${k.repoDir ?? 'another repository'}\` (a local repository, no remote), seen from a session of this repository — not pushed anywhere. → ${UNSTAGE(path)} there.`;
    case 'local':
      return `${head} Local repository only (no remote), not pushed anywhere: the file stays on this machine unless a remote is added. → ${UNSTAGE(path)}.`;
    case 'public':
      return `${head} PUBLIC repository (\`${repo?.display ?? ''}\`): once pushed, anyone can read it. → Remove it from the index now (\`git rm --cached ${path}\`) and rotate the key.`;
    case 'remote': {
      const hint =
        repo && repo.isPublic === null
          ? ` Visibility: ${visibilityText(repo)} — is this repository public? Mark it in Settings › Secret files.`
          : '';
      return `${head} This repository has a remote (\`${repo?.display ?? 'remote'}\`): the next push sends it there. → ${UNSTAGE(path)} now, rotate the key if it was pushed.${hint}`;
    }
    default:
      return `${head} → ${UNSTAGE(path)}, rotate the key if it was pushed.`;
  }
}

/** Short label of a level for the Key files table. */
export const KEY_FILE_LEVEL_LABEL: Record<KeyFileLevel, string> = {
  'cert-bundle': 'probably a public certificate bundle',
  'other-repo': 'in another repository',
  'other-repo-local':
    'belongs to another local repository (no remote), not pushed anywhere',
  local: 'local repository only (no remote), not pushed anywhere',
  remote: 'repository with a remote — the next push sends it there',
  public: 'PUBLIC repository — anyone can read it once pushed',
};

const HEADER_LABELS: Record<string, string> = {
  alg: 'Signing algorithm (alg)',
  typ: 'Token type (typ)',
  kid: 'Signing key id (kid)',
};

/**
 * Every opaque run that could be a credential (20+ token characters with a letter and a digit)
 * shown as `head…tail (len N)`, long text cut — also for claims stored before the scan masked them.
 */
export function maskOpaque(text: string): string {
  const masked = text.replace(/[A-Za-z0-9+/=_-]{20,}/g, (run) =>
    /[A-Za-z]/.test(run) && (/[0-9]/.test(run) || /[A-Z0-9]{16,}/.test(run))
      ? `${run.slice(0, 4)}…${run.slice(-2)} (len ${run.length})`
      : run,
  );
  return masked.length > 200 ? `${masked.slice(0, 200)}…` : masked;
}

/** Short labels of registered / common JWT claims; an unknown claim keeps its raw name. */
const CLAIM_LABELS: Record<string, string> = {
  jti: 'Token ID',
  scope: 'Scopes',
  scp: 'Scopes',
  azp: 'Authorized party',
  client_id: 'Client ID',
  sid: 'Sign-in session ID',
  auth_time: 'Signed in at',
  amr: 'Sign-in methods',
  acr: 'Authentication level',
  nonce: 'Nonce',
  email: 'E-mail',
  email_verified: 'E-mail verified',
  name: 'Name',
  preferred_username: 'User name',
  upn: 'User principal name',
  roles: 'Roles',
  groups: 'Groups',
  role: 'Role',
  tid: 'Tenant ID',
  oid: 'Object ID',
  appid: 'App ID',
  ver: 'Token version',
  typ: 'Token type',
  key: 'Key name',
  path: 'Path',
};

/** "Scopes (scope)": a known claim's label with its raw name; an unknown one as is. */
function claimLabel(name: string): string {
  const label = CLAIM_LABELS[name];
  return label ? `${label} (${name})` : name;
}

/** One time claim as a date line. */
export interface JwtTime {
  claim: 'iat' | 'nbf' | 'exp';
  label: string;
  date: string;
}

const TIME_LABELS: Record<JwtTime['claim'], string> = {
  iat: 'Issued',
  nbf: 'Valid from',
  exp: 'Expires',
};

/** `YYYY-MM-DD HH:mm UTC` of a NumericDate (seconds). */
function utc(seconds: number): string {
  const d = new Date(seconds * 1000);
  if (Number.isNaN(d.getTime())) return String(seconds);
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** What a decode dialog shows: issuer → audience, subject, dates, expiry, the other claims. */
export function jwtSummary(
  jwt: SecretJwtContext,
  nowMs: number,
): {
  issuer: string | null;
  audience: string | null;
  subject: string | null;
  times: JwtTime[];
  expired: boolean | null;
  header: [string, string][];
  rest: [string, string][];
} {
  const c = jwt.claims;
  const text = (v: unknown): string | null =>
    v === undefined
      ? null
      : maskOpaque(Array.isArray(v) ? v.join(', ') : String(v));
  const times: JwtTime[] = [];
  for (const claim of ['iat', 'nbf', 'exp'] as const) {
    const v = c[claim];
    if (typeof v === 'number')
      times.push({ claim, label: TIME_LABELS[claim], date: utc(v) });
  }
  const exp = c['exp'];
  const shown = new Set(['iss', 'aud', 'sub', 'iat', 'nbf', 'exp']);
  return {
    issuer: text(c['iss']),
    audience: text(c['aud']),
    subject: text(c['sub']),
    times,
    expired: typeof exp === 'number' ? exp * 1000 < nowMs : null,
    header: Object.entries(jwt.header).map(([k, v]) => [
      HEADER_LABELS[k] ?? k,
      String(v),
    ]),
    rest: Object.entries(c)
      .filter(([k]) => !shown.has(k))
      .map(([k, v]) => [claimLabel(k), text(v) ?? '']),
  };
}
