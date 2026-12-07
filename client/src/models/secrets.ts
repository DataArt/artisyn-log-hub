/**
 * Response shapes of the secret audit API (KB `secret-audit.md` › API; server
 * `server/src/secrets/secret-audit.types.ts`). No shape carries a secret value: findings expose a
 * mask, a 16-hex `secretId` (the head of the HMAC fingerprint) and the stored location with every
 * found value already replaced.
 */

export type SecretSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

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
  at: string | null;
  ok: boolean;
}

export interface SecretReportSecret {
  /** Null for a finding with no value (a secret file read): grouped by rule and path. */
  secretId: string | null;
  ruleId: string;
  category: string;
  severity: string;
  mask: string;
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
  firstSeen: { sessionId: string; at: string | null };
  stillInGitIn: { sessionId: string; at: string | null };
  sessions: number;
  ok: boolean;
  /** Latest open occurrence: target of "OK, this time". */
  findingKey: string;
}

export interface SecretKeyFilesResponse {
  sessionsWithGitStatus: number;
  totalSessions: number;
  patterns: string[];
  files: SecretKeyFileRow[];
}

export type SecretOkScope = 'finding' | 'secret' | 'file';

export interface SecretOkMarkRow {
  id: number;
  scope: SecretOkScope;
  ruleId: string | null;
  mask: string | null;
  filePath: string | null;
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
  hookVersion?: string;
}

export interface SessionSecretFinding extends SecretOccurrence {
  secretId: string | null;
  ruleId: string;
  category: string;
  mask: string;
}

export interface SessionSecretsResponse {
  status: 'scanned' | 'pending';
  ruleSetVersion: number;
  openCount: number;
  okCount: number;
  findings: SessionSecretFinding[];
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
