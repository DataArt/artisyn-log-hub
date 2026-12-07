/**
 * Response shapes of the secret audit API (KB `secret-audit.md` › API; server
 * `server/src/secrets/secret-audit.types.ts`). No shape carries a secret value: findings expose a
 * mask, a 16-hex `secretId` (the head of the HMAC fingerprint) and the stored location with every
 * found value already replaced.
 */

export type SecretSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/** `GET /api/v1/admin/secret-scan`: counts only, the Admin › System Secret scan card. */
export interface SecretScanAdminStatus {
  ruleSetVersion: number;
  intervalMs: number;
  batch: number;
  transcripts: {
    total: number;
    scanned: number;
    pending: number;
    /** Not reached by the start-up backfill yet. */
    notQueued: number;
    /** Pending with failed attempts (retried with backoff). */
    failing: number;
  };
  findings: { total: number; sessions: number };
  lastScannedAt: string | null;
  errors: { errorClass: string; transcripts: number }[];
}

/**
 * Safe context of a found value (`secret_findings.context`): never the value or a snippet. Null
 * on findings scanned before rule set 2 and on findings with no value.
 */
export interface SecretValueContext {
  /** Identifier the value was assigned to (`accountId`, `DB_PASSWORD`, `token`). */
  key?: string;
  container?:
    | 'json'
    | 'url-query'
    | 'env'
    | 'cli-flag'
    | 'header'
    | 'yaml'
    | 'text';
  shape?: {
    len: number;
    charset:
      | 'uuid'
      | 'hex'
      | 'alnum-lower'
      | 'alnum'
      | 'base64url'
      | 'base64'
      | 'mixed';
  };
  /** The keyword that triggered a keyword rule. */
  keyword?: string;
  /** A JWT finding: decoded header and short scalar claims (never the token). */
  jwt?: SecretJwtContext;
  /** A key file seen in another repository's git status: that directory's base name. */
  repoDir?: string;
  /** A key-named `.pem` that looks like a certificate bundle. */
  certBundle?: boolean;
  /** A JWT needing no action: expired at scan time, or a GitHub image-link token. */
  noAction?: 'expired' | 'github-image-link';
  /** An AWS access key ID with no secret key next to it. */
  alone?: boolean;
}

export interface SecretJwtContext {
  header: { alg?: string; typ?: string; kid?: string };
  claims: Record<string, string | number | boolean | string[]>;
}

/** How loud a key file in git is (read time). */
export type KeyFileLevel =
  | 'cert-bundle'
  | 'other-repo'
  | 'other-repo-local'
  | 'local'
  | 'remote'
  | 'public';

/** Why the automatic visibility check gave its answer. */
export type RepoProbeReason =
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

/** A repository's remote and visibility, as the secret audit knows it. */
export interface RepoExposure {
  kind: 'local' | 'remote';
  /** `host/owner/repo`, or the folder name of a local-only repository. */
  display: string;
  /** Manual setting, else the automatic check; null = unknown. */
  isPublic: boolean | null;
  source: 'manual' | 'probe' | null;
  probe: {
    visibility: 'public' | 'private' | 'unknown';
    reason: RepoProbeReason;
    checkedAt: string | null;
  } | null;
}

/** How a session is named: its first prompt, branch and start (the Sessions list source). */
export interface SessionLabel {
  title: string | null;
  branch: string | null;
  startedAt: string | null;
  /** The finding is in a sub-agent of this session. */
  subAgent: boolean;
  /** That sub-agent: its session id, description / workflow phase and start. */
  agent?: {
    sessionId: string;
    description: string | null;
    phase: string | null;
    startedAt: string | null;
  } | null;
}

/** Where a repeated value was first seen. */
export interface FirstSeenElsewhere {
  at: string | null;
  sessionId: string | null;
  repoId: number | null;
  repoUrl: string | null;
}

/** One finding as its owner sees it. */
export interface SecretOccurrence {
  /** Target of an "OK, this finding" mark. */
  findingKey: string;
  /** Root session id: the Logs page of the occurrence. */
  sessionId: string;
  /** The transcript (`logs.id`) the finding is in. */
  logId: number;
  /** Index of the line in the stored transcript (what the Logs view addresses). */
  line: number;
  messageId: string | null;
  toolUseId: string | null;
  toolName: string | null;
  mcpServer: string | null;
  source: string;
  severity: string;
  /** Command or file path with every found value replaced by `[SECRET]`. */
  location: string | null;
  /** The file the finding is about (key file, file read or write); may be a local path. */
  filePath?: string | null;
  context?: SecretValueContext | null;
  at: string | null;
  ok: boolean;
  /** The same value was in an earlier session of yours: a re-exposure. */
  seenAgain?: boolean;
  /** The session as people recognise it; older servers send none. */
  session?: SessionLabel;
  /** With `seenAgain`: where the value was first seen. */
  firstSeenElsewhere?: FirstSeenElsewhere | null;
  /** A key file of another repository already marked OK there: that folder. */
  okElsewhere?: string;
}

export interface SecretReportSecret {
  /** Null for a finding with no value (a secret file read): grouped by rule and path. */
  secretId: string | null;
  ruleId: string;
  category: string;
  severity: string;
  mask: string;
  /** The origin occurrence's context. */
  context?: SecretValueContext | null;
  origin: {
    source: string;
    sessionId: string;
    line: number;
    at: string | null;
  };
  /** Sources in order of first appearance (origin → where it went). */
  sources: string[];
  /** Oldest first; the first one is the origin. */
  occurrences: SecretOccurrence[];
  /** The same secret in other people's sessions: counts only. */
  others: { people: number; sessions: number };
}

export interface SecretReportResponse {
  scan: {
    ruleSetVersion: number;
    scannedSessions: number;
    totalSessions: number;
    pendingSessions: number;
  };
  tiles: {
    critical: number;
    sentIntoTool: number;
    outOfTool: number;
    keyword: number;
    info: number;
  };
  secrets: SecretReportSecret[];
  /** Findings (key files excluded) marked OK by the caller. */
  okCount: number;
}

export interface SecretKeyFileRow {
  path: string;
  /** git status letters (`A`, `M`, `AM`, `R`). */
  status: string;
  looksLike: string;
  firstSeen: { sessionId: string; at: string | null; session?: SessionLabel };
  stillInGitIn: {
    sessionId: string;
    at: string | null;
    session?: SessionLabel;
  };
  sessions: number;
  ok: boolean;
  /** Latest open occurrence: target of "OK, this time". */
  findingKey: string;
  okElsewhere?: string;
  repoDir?: string | null;
  certBundle?: boolean;
  level?: KeyFileLevel;
  severity?: string;
}

export interface SecretKeyFilesResponse {
  sessionsWithGitStatus: number;
  totalSessions: number;
  patterns: string[];
  files: SecretKeyFileRow[];
  repo?: RepoExposure;
}

export type SecretOkScope = 'finding' | 'secret' | 'file';

export interface SecretOkMarkRow {
  id: number;
  scope: SecretOkScope;
  ruleId: string | null;
  mask: string | null;
  filePath: string | null;
  /** The file of the finding the mark covers (newer servers). */
  findingFilePath?: string | null;
  sessions: number;
  createdAt: string;
}

export type SecretOkMarkInput =
  | { scope: 'finding'; findingKey: string }
  | { scope: 'secret'; secretId: string }
  | { scope: 'file'; filePath: string };

export interface SecretFilesResponse {
  patterns: string[];
  source: 'custom' | 'deny-rules' | 'none';
  fromSessionId?: string;
  fromSession?: SessionLabel;
  hookVersion?: string;
  visibility?: RepoExposure;
  /** The caller owns the repository: the owner-only writes accept it from any view. */
  canEdit?: boolean;
}

export interface SessionSecretFinding extends SecretOccurrence {
  secretId: string | null;
  ruleId: string;
  category: string;
  mask: string;
  keyFileLevel?: KeyFileLevel | null;
}

export interface SessionSecretsResponse {
  status: 'scanned' | 'pending';
  ruleSetVersion: number;
  openCount: number;
  okCount: number;
  findings: SessionSecretFinding[];
  repo?: RepoExposure | null;
}

export interface TeamSecretAggregateRow {
  ruleId: string;
  source: string;
  findings: number;
  distinctSecrets: number;
  markedOk: number;
  people: number;
}

export interface TeamSecretPersonRow {
  userId: number;
  displayName: string;
  findings: number;
  distinctSecrets: number;
  markedOk: number;
}

export interface TeamSecretAggregatesResponse {
  rows: TeamSecretAggregateRow[];
  /** Present only for the team owner. */
  perPerson?: TeamSecretPersonRow[];
}

export interface TeamSecretPatternRow {
  id: number;
  name: string;
  regex: string;
  severity: string;
  examplesMatch: string[];
  examplesNoMatch: string[];
  disabledReason: string | null;
  updatedAt: string;
}

export interface TeamSecretPatternsResponse {
  version: number;
  rescan: { done: number; total: number };
  patterns: TeamSecretPatternRow[];
}

/** A team pattern that also applies to a repository (read-only there). */
export interface InheritedTeamPatternRow {
  teamId: number;
  teamName: string;
  name: string;
  regex: string;
  severity: string;
  disabledReason: string | null;
}

/** `GET /repositories/:id/secret-patterns` (2026-12-08 secret-settings-layout). */
export interface RepoSecretPatternsResponse {
  canEdit: boolean;
  patterns: TeamSecretPatternRow[];
  teamPatterns: InheritedTeamPatternRow[];
}

export interface TeamSecretPatternInput {
  name: string;
  regex: string;
  severity: SecretSeverity;
  examplesMatch: string[];
  examplesNoMatch: string[];
}

export interface TeamPatternExampleResult {
  example: string;
  expected: 'match' | 'no-match';
  matched: boolean;
  /** Mask of the first matched value; never the value. */
  mask: string | null;
}

export interface TeamPatternTestResponse {
  ok: boolean;
  error?: string;
  results: TeamPatternExampleResult[];
}
