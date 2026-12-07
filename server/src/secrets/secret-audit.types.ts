/**
 * Response shapes of the secret audit API (KB `secret-audit.md` › API). No shape carries a secret
 * value: findings expose a mask, a 16-hex `secretId` (the head of the HMAC fingerprint) and the
 * stored location with the value already replaced.
 */
import type { SecretFilesSource } from './secret-file-settings';
import type {
  TeamPatternError,
  TeamPatternExampleResult,
} from './team-patterns';

/** One finding as its owner sees it. */
export interface SecretOccurrence {
  /** `secret_findings.occurrence_key`: the target of an "OK, this finding" mark. */
  findingKey: string;
  /** `sessions.session_id` of the tree's root session (the Logs page of the occurrence). */
  sessionId: string;
  /** The transcript (`logs.id`) the finding is in. */
  logId: number;
  /** Index of the line in the stored `logs.body` array. */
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
  /** Null for a finding with no value (a secret file read): grouped by rule and path instead. */
  secretId: string | null;
  ruleId: string;
  category: string;
  /** The highest severity of its occurrences. */
  severity: string;
  mask: string;
  origin: {
    source: string;
    sessionId: string;
    line: number;
    at: string | null;
  };
  /** Sources in order of first appearance (the travel: origin → where it went). */
  sources: string[];
  /** Oldest first; the first one is the origin. */
  occurrences: SecretOccurrence[];
  /** The same fingerprint in sessions of other people sharing a team that has this repo. */
  others: { people: number; sessions: number };
}

export interface SecretReportResponse {
  scan: {
    ruleSetVersion: number;
    scannedSessions: number;
    totalSessions: number;
    pendingSessions: number;
  };
  /** Open (not OK) findings, key files excluded. */
  tiles: {
    critical: number;
    sentIntoTool: number;
    outOfTool: number;
    keyword: number;
    info: number;
  };
  /** Secrets with at least one open occurrence. */
  secrets: SecretReportSecret[];
  /** Findings (key files excluded) marked OK by the caller and so not counted as open. */
  okCount: number;
}

export interface KeyFileRow {
  path: string;
  /** git status letters of the latest occurrence (`A`, `M`, `AM`, `R`). */
  status: string;
  looksLike: string;
  firstSeen: { sessionId: string; at: string | null };
  stillInGitIn: { sessionId: string; at: string | null };
  sessions: number;
  /** Every occurrence is OK. */
  ok: boolean;
  /** Latest open occurrence (latest overall when all are OK): target of "OK, this time". */
  findingKey: string;
}

export interface KeyFilesResponse {
  sessionsWithGitStatus: number;
  totalSessions: number;
  patterns: string[];
  files: KeyFileRow[];
}

export interface OkMarkRow {
  id: number;
  scope: 'finding' | 'secret' | 'file';
  ruleId: string | null;
  mask: string | null;
  filePath: string | null;
  /** Sessions of this repository with findings the mark covers. */
  sessions: number;
  createdAt: string;
}

export interface SecretFilesResponse {
  patterns: string[];
  source: SecretFilesSource;
  fromSessionId?: string;
  /** The repository's last reported hook version. */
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

export interface TeamPatternTestResponse {
  ok: boolean;
  error?: TeamPatternError;
  results: TeamPatternExampleResult[];
}
