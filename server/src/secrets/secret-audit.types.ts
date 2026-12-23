/**
 * Response shapes of the secret audit API (KB `secret-audit.md` › API). No shape carries a secret
 * value: findings expose a mask, a 16-hex `secretId` (the head of the HMAC fingerprint) and the
 * stored location with the value already replaced.
 */
import type { SecretFilesSource } from './secret-file-settings';
import type { KeyFileLevel, RepoExposure } from './repo-visibility';
import type { SecretValueContext } from './secret-types';
import type {
  TeamPatternError,
  TeamPatternExampleResult,
} from './team-patterns';

/**
 * How a session is named, the same source the Sessions list uses: the root session's first prompt
 * (its `artisyn` log's `first_prompt`), branch and start time; `subAgent` when the finding is in
 * one of its sub-agents. The client trims the title.
 */
export interface SessionLabel {
  title: string | null;
  branch: string | null;
  startedAt: string | null;
  subAgent: boolean;
  /**
   * The sub-agent the finding is in (`subAgent`): its own session id, its Task description /
   * workflow phase (what the Agent Tree shows) and its transcript's start; null otherwise.
   */
  agent: {
    sessionId: string;
    description: string | null;
    phase: string | null;
    startedAt: string | null;
  } | null;
}

/** Where a repeated value was first seen: time, root session and the owner's repository row. */
export interface FirstSeenElsewhere {
  at: string | null;
  sessionId: string | null;
  repoId: number | null;
  repoUrl: string | null;
}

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
  /** Key, container, shape and keyword of the value; null for a finding scanned before rule set 2 or with no value. */
  context: SecretValueContext | null;
  /** The file the finding is about (key file, file read or write), value replaced. */
  filePath: string | null;
  at: string | null;
  ok: boolean;
  /**
   * The same value (fingerprint) was in an earlier finding of the caller's in another session
   * tree: a re-exposure. Computed at read time.
   */
  seenAgain: boolean;
  /** The session as people recognise it (`sessionId` stays the link target). */
  session: SessionLabel;
  /** With `seenAgain`: where the value was first seen; null otherwise. */
  firstSeenElsewhere: FirstSeenElsewhere | null;
  /** A key file of another repository already marked OK there: that repository's folder. */
  okElsewhere?: string;
}

export interface SecretReportSecret {
  /** Null for a finding with no value (a secret file read): grouped by rule and path instead. */
  secretId: string | null;
  ruleId: string;
  category: string;
  /** The highest severity of its occurrences. */
  severity: string;
  mask: string;
  /** The origin occurrence's context. */
  context: SecretValueContext | null;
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
  firstSeen: { sessionId: string; at: string | null; session: SessionLabel };
  stillInGitIn: { sessionId: string; at: string | null; session: SessionLabel };
  sessions: number;
  /** Every occurrence is OK. */
  ok: boolean;
  /** Latest open occurrence (latest overall when all are OK): target of "OK, this time". */
  findingKey: string;
  /** Marked OK in the other repository it belongs to (`repoDir` case): that folder. */
  okElsewhere?: string;
  /** Base name of another repository's directory when git status came from there, else null. */
  repoDir: string | null;
  /** A `.pem` named like a certificate bundle (probably public). */
  certBundle: boolean;
  /** How loud the file is for this repository, computed at read time. */
  level: KeyFileLevel;
  severity: string;
}

export interface KeyFilesResponse {
  sessionsWithGitStatus: number;
  totalSessions: number;
  patterns: string[];
  files: KeyFileRow[];
  /** Local-only or remote, and whether it is public (manual setting, else the probe). */
  repo: RepoExposure;
}

export interface OkMarkRow {
  id: number;
  scope: 'finding' | 'secret' | 'file';
  ruleId: string | null;
  mask: string | null;
  filePath: string | null;
  /** The file of the finding the mark covers (a key file's path, a read file), when it has one. */
  findingFilePath: string | null;
  /** Sessions of this repository with findings the mark covers. */
  sessions: number;
  createdAt: string;
}

export interface SecretFilesResponse {
  /** Files that hold secrets: globs such as `config/*.pem`, or `Read(…)` rules of Claude Code. */
  patterns: string[];
  /**
   * `custom`: a list saved here. `deny-rules`: the `Read(…)` deny rules of the project settings in
   * the owner's latest session that reported them. `none`: neither is known, the list is empty.
   */
  source: SecretFilesSource;
  fromSessionId?: string;
  /** How `fromSessionId` is named (its first prompt, branch, start). */
  fromSession?: SessionLabel;
  /** The repository's last reported hook version. */
  hookVersion?: string;
  /** The repository's visibility: manual setting, probe answer and its reason. */
  visibility: RepoExposure;
  /**
   * The caller owns this repository row, so the owner-only PUT / DELETE routes accept it — in the
   * personal view and in a team view alike (2026-12-08 secret-settings-layout).
   */
  canEdit: boolean;
}

/** One repository secret pattern (2026-12-08 secret-settings-layout); same shape as a team one. */
export type RepoSecretPatternRow = TeamSecretPatternRow;

/** A team pattern that also applies to the repository (read-only here). */
export interface InheritedTeamPatternRow {
  /** The team the pattern belongs to; it is changed there. */
  teamId: number;
  teamName: string;
  name: string;
  /** JavaScript regular expression; the text it matches is reported as a secret. */
  regex: string;
  /** Severity of the findings: `critical`, `high`, `medium`, `low` or `info`. */
  severity: string;
  /** `time-limit` when the scan turned the pattern off because it ran too long, else null. */
  disabledReason: string | null;
}

export interface RepoSecretPatternsResponse {
  /** The caller owns the repository row: the write routes accept it. */
  canEdit: boolean;
  /** The repository's own patterns, the one created first at the top. */
  patterns: RepoSecretPatternRow[];
  /** Enabled and disabled patterns of the teams that hold this repository URL and its owner. */
  teamPatterns: InheritedTeamPatternRow[];
}

export interface SessionSecretFinding extends SecretOccurrence {
  secretId: string | null;
  ruleId: string;
  category: string;
  mask: string;
  /** A key file's read-time level (its `severity` follows it); null for other findings. */
  keyFileLevel: KeyFileLevel | null;
}

export interface SessionSecretsResponse {
  status: 'scanned' | 'pending';
  ruleSetVersion: number;
  openCount: number;
  okCount: number;
  findings: SessionSecretFinding[];
  /** The loudest of the session's repositories (key-file levels), null when it has none. */
  repo: RepoExposure | null;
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
  /** Unique among the patterns of the team or repository, upper and lower case being different. */
  name: string;
  /** JavaScript regular expression; the text it matches is reported as a secret. */
  regex: string;
  /** Severity of the findings: `critical`, `high`, `medium`, `low` or `info`. */
  severity: string;
  /** Texts in which the pattern must find a secret; checked at every save. */
  examplesMatch: string[];
  /** Texts in which it must find none; checked at every save. */
  examplesNoMatch: string[];
  /**
   * `time-limit` when the scan turned the pattern off because it ran too long on a transcript;
   * saving the pattern again turns it on. Null while the pattern is in use.
   */
  disabledReason: string | null;
  /** Time of the last save, ISO 8601. */
  updatedAt: string;
}

export interface TeamSecretPatternSet {
  /** Grows by one with every change of the team's patterns; 0 before the first one. */
  version: number;
  /** The patterns, the one created first at the top. */
  patterns: TeamSecretPatternRow[];
}

export interface TeamSecretPatternsResponse extends TeamSecretPatternSet {
  rescan: { done: number; total: number };
}

export interface TeamPatternTestResponse {
  ok: boolean;
  error?: TeamPatternError;
  results: TeamPatternExampleResult[];
}
