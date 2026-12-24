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

/** What helps to recognise the session of a finding. */
export interface SessionLabel {
  /** First prompt of the session with values that look like secrets replaced. Null when unknown. */
  title: string | null;
  /** Git branch of the session, null when unknown. */
  branch: string | null;
  /** Start of the session, ISO 8601. Null when unknown. */
  startedAt: string | null;
  /** True when the finding is in the transcript of a sub-agent. */
  subAgent: boolean;
  /** That sub-agent. Null when the finding is in the session itself. */
  agent: {
    /** Id of the sub-agent's own session. */
    sessionId: string;
    /** Task that the sub-agent was given, in a few words. Null when unknown. */
    description: string | null;
    /** Phase of the workflow in which it ran, null outside a workflow. */
    phase: string | null;
    /** Start of the sub-agent, ISO 8601. Null when unknown. */
    startedAt: string | null;
  } | null;
}

/** The first finding of the same value in another session of yours. */
export interface FirstSeenElsewhere {
  /** Time of that finding, ISO 8601. */
  at: string | null;
  /** Id of that session, null when unknown. */
  sessionId: string | null;
  /** Id of the repository of that session, null when it has none. */
  repoId: number | null;
  /** URL of that repository, null when the session has none. */
  repoUrl: string | null;
}

/** One place where a secret was found. */
export interface SecretOccurrence {
  /**
   * Id of the finding. It stays the same when the transcript is searched again, as long as the same
   * rule finds the value at the same place. A mark of the scope `finding` covers the finding with
   * this id.
   */
  findingKey: string;
  /** Id of the main session, also when the finding is in one of its sub-agents. */
  sessionId: string;
  /** Number of the stored transcript that holds it, within this Log Hub. */
  logId: number;
  /** Line of that transcript, counted from 0. */
  line: number;
  /** Id of the message in the transcript, null when the line has none. */
  messageId: string | null;
  /** Id of the tool use it belongs to, null when it is not part of one. */
  toolUseId: string | null;
  /** Name of that tool in Claude Code, null when it is not part of a tool use. */
  toolName: string | null;
  /** MCP server of that tool, null for other tools. */
  mcpServer: string | null;
  /**
   * Where in the session it was found. `prompt`: a user prompt. `model-text`: text written by the
   * model. `file-read`: a file attached to the conversation. `injected-meta`: context that Claude
   * Code added. `attachment`: another attachment. `into:<kind>`: the input of a tool.
   * `out-of:<kind>`: the output of a tool, where the kind is `shell`, `mcp`, `file-write`,
   * `file-read`, `web`, `subagent` or `other`. `other`: anything else.
   */
  source: string;
  /**
   * How serious it is: `critical`, `high`, `medium`, `low` or `info`. For a key file it depends on
   * the repository, see `keyFileLevel`.
   */
  severity: string;
  /**
   * The command or file path in which it was found, with every found value replaced by `[SECRET]`.
   * For a key file: its git status letters. Null when there is neither.
   */
  location: string | null;
  /**
   * What is known about the value without showing it. Null when there is no value, and for findings
   * of an older version of the rules.
   */
  context: SecretValueContext | null;
  /**
   * The file that was read, written or is a key file; relative to the working directory of the
   * session when it is inside. Null when no file is involved.
   */
  filePath: string | null;
  /** Time of the line, ISO 8601. Null when it has none. */
  at: string | null;
  /** Whether you marked it as OK: this finding, its value or its file. */
  ok: boolean;
  /** True when the same value was already found earlier in another session of yours. */
  seenAgain: boolean;
  /** The session, as people recognise it. */
  session: SessionLabel;
  /** When `seenAgain` is true: where the value was found first. Null otherwise. */
  firstSeenElsewhere: FirstSeenElsewhere | null;
  /**
   * Only for a key file of another repository that you marked as OK there: the folder name of that
   * repository.
   */
  okElsewhere?: string;
}

/** A secret and every place where it was found. */
export interface SecretReportSecret {
  /**
   * Identifies the value: the same value has the same id wherever it is found on this server. Null
   * when no value was recognised, only a file known to hold secrets; such findings are grouped by
   * rule and file.
   */
  secretId: string | null;
  /**
   * Rule that found it, such as `jwt` or `private-key`; `team.<id>` and `repo.<id>` are patterns
   * set up by a team or for the repository.
   */
  ruleId: string;
  /**
   * Kind of rule. `preset`, `precise`: the format of a known kind of key. `private-key`: a private
   * key. `context`: recognised by the text around it, such as a password in a command. `keyword`: a
   * value that has the length and characters of a provider's keys and counts only because a word
   * that belongs to that provider, such as `mistral` or `DD_API_KEY`, stands shortly before it; the
   * least certain kind. `team`: a pattern set up by a team or for the repository.
   * `secret-file-read`: a file known to hold secrets was read, and no value was recognised in it.
   */
  category: string;
  /** The highest severity of its findings: `critical`, `high`, `medium`, `low` or `info`. */
  severity: string;
  /**
   * What can be shown of the value: its first 4 and last 2 characters and its length, or only the
   * rule and the length for a short one. For a private key its type, for a finding about a file
   * what the file name looks like or the file name.
   */
  mask: string;
  /**
   * What is known about the value at its first finding, without showing it. Null when there is no
   * value, and for findings of an older version of the rules.
   */
  context: SecretValueContext | null;
  /** The oldest finding. */
  origin: {
    /** Where in the session it was found, as `source` of an occurrence. */
    source: string;
    /** Id of the main session. */
    sessionId: string;
    /** Line of the transcript, counted from 0. */
    line: number;
    /** Time of the line, ISO 8601. Null when it has none. */
    at: string | null;
  };
  /** All sources it was found in, in the order in which it reached them. */
  sources: string[];
  /** All its findings, also those marked as OK, oldest first. */
  occurrences: SecretOccurrence[];
  /**
   * The same value in sessions of other people in this repository: those who are with you in a team
   * that has it. Only numbers.
   */
  others: {
    /** Number of these people. */
    people: number;
    /** Number of their sessions. */
    sessions: number;
  };
}

/** The secret audit of your sessions in a repository. */
export interface SecretReportResponse {
  /** How much of your sessions was searched. */
  scan: {
    /**
     * Version of the built-in rules of this server. When it changes, all sessions are searched
     * again.
     */
    ruleSetVersion: number;
    /** Sessions that are fully searched with the current rules. */
    scannedSessions: number;
    /** All your sessions in the repository; sub-agents are not counted separately. */
    totalSessions: number;
    /**
     * Sessions that still have to be searched, or searched again. Above 0, the report may be
     * incomplete.
     */
    pendingSessions: number;
  };
  /**
   * Numbers of findings that are not marked as OK. A secret found in three places counts three
   * times, and one finding can be in several of the numbers.
   */
  tiles: {
    /** Findings with the severity `critical`. */
    critical: number;
    /** Findings in the input of a tool, such as a command or a file that was written. */
    sentIntoTool: number;
    /** Findings in the output of a tool, such as a file that was read. */
    outOfTool: number;
    /** Findings of the category `keyword`, the least certain ones. */
    keyword: number;
    /** Findings with the severity `info`, which normally need no action. */
    info: number;
  };
  /**
   * Secrets with at least one finding that is not marked as OK: the most severe first, then those
   * with most findings.
   */
  secrets: SecretReportSecret[];
  /** Findings that you marked as OK. */
  okCount: number;
}

/** A key file that was about to be committed to git. */
export interface KeyFileRow {
  /** Path as `git status` shows it, normally relative to the root of the repository. */
  path: string;
  /**
   * Letters of `git status` when it was last seen: `A` added, `M` modified, `AM` added and then
   * modified, `R` renamed.
   */
  status: string;
  /** What its name looks like: a name pattern such as `*.pem`, or `SSH private key`. */
  looksLike: string;
  /** The first session in which it was seen. */
  firstSeen: {
    /** Id of the main session. */
    sessionId: string;
    /** Time it was seen there, ISO 8601. Null when unknown. */
    at: string | null;
    /** The session, as people recognise it. */
    session: SessionLabel;
  };
  /** The latest session in which it was seen; the same as `firstSeen` when there is only one. */
  stillInGitIn: {
    /** Id of the main session. */
    sessionId: string;
    /** Time it was seen there, ISO 8601. Null when unknown. */
    at: string | null;
    /** The session, as people recognise it. */
    session: SessionLabel;
  };
  /** Number of your sessions in which it was seen. */
  sessions: number;
  /** True when you marked all its findings as OK. */
  ok: boolean;
  /** Identifies its latest finding that is not marked as OK, or the latest one when all are. */
  findingKey: string;
  /**
   * Only for a file of another repository that you marked as OK there: the folder name of that
   * repository.
   */
  okElsewhere?: string;
  /**
   * Folder name of the repository it belongs to when that is not the one of the session. Null
   * otherwise.
   */
  repoDir: string | null;
  /**
   * True for a `.pem` file whose name says that it holds certificates; those are normally public.
   */
  certBundle: boolean;
  /**
   * Why it is as serious as it is. `public`: the repository is public. `remote`: it has a remote
   * and is private or unknown. `local`: it has no remote. `other-repo`: the file is in another
   * repository. `other-repo-local`: in another one, which has no remote. `cert-bundle`: probably
   * only certificates.
   */
  level: KeyFileLevel;
  /**
   * Follows from `level`: `critical` for `public` and `remote`, `high` for `other-repo`, `low` for
   * the others.
   */
  severity: string;
}

/** Key files in git, seen in your sessions in a repository. */
export interface KeyFilesResponse {
  /** Your sessions whose transcript holds a `git status`. Only those can show a key file. */
  sessionsWithGitStatus: number;
  /** All your sessions in the repository; sub-agents are not counted separately. */
  totalSessions: number;
  /** The file names that count as key files. */
  patterns: string[];
  /** The files, the most severe first, then by path. */
  files: KeyFileRow[];
  /** Whether the repository has a remote and is public; it decides how serious the files are. */
  repo: RepoExposure;
}

/** A mark that declares findings to be harmless. */
export interface OkMarkRow {
  /** Id of the mark. */
  id: number;
  /**
   * What it covers. `finding`: one finding. `secret`: a value, wherever it is found, until it turns
   * up in a new kind of source. `file`: every finding about one file of this repository.
   */
  scope: 'finding' | 'secret' | 'file';
  /** Rule of the latest finding it covers in this repository, null when it covers none. */
  ruleId: string | null;
  /** Mask of that finding, null when it covers none. */
  mask: string | null;
  /** The marked file, for the scope `file`. Null otherwise. */
  filePath: string | null;
  /** File of the finding it covers, such as a file that was read. Null when there is none. */
  findingFilePath: string | null;
  /** Your sessions in this repository with findings it covers. 0 when none is left. */
  sessions: number;
  /** Time you made the mark, ISO 8601. */
  createdAt: string;
}

/** Which files of a repository hold secrets, and whether it is public. */
export interface SecretFilesResponse {
  /** Files that hold secrets: globs such as `config/*.pem`, or `Read(…)` rules of Claude Code. */
  patterns: string[];
  /**
   * `custom`: a list saved in Log Hub. `deny-rules`: no list is saved, so the files that the
   * settings of Claude Code forbid to read are used, as the owner's latest session reported them.
   * `none`: neither is known, the list is empty. If the repository entry is not yours, only the
   * rules from the settings of the project are listed, not the owner's personal ones.
   */
  source: SecretFilesSource;
  /** With `deny-rules`: id of the session that reported them. Missing otherwise. */
  fromSessionId?: string;
  /** That session, as people recognise it. Missing without `fromSessionId`. */
  fromSession?: SessionLabel;
  /** Version of the Log Hub hook that last reported from the repository. Missing when unknown. */
  hookVersion?: string;
  /** Whether the repository has a remote and is public. */
  visibility: RepoExposure;
  /**
   * Whether the repository entry is yours, so that you may change these settings in the Log Hub UI.
   * An access token can only read them.
   */
  canEdit: boolean;
}

/** One repository secret pattern (2026-12-08 secret-settings-layout); same shape as a team one. */
export type RepoSecretPatternRow = TeamSecretPatternRow;

/** A pattern of a team that also applies to the repository. */
export interface InheritedTeamPatternRow {
  /** Id of the team. */
  teamId: number;
  /** Name of the team. */
  teamName: string;
  /** Name of the pattern. */
  name: string;
  /** JavaScript regular expression; the text it matches is reported as a secret. */
  regex: string;
  /** Severity of its findings: `critical`, `high`, `medium`, `low` or `info`. */
  severity: string;
  /**
   * `time-limit` when it was switched off because it took too long on a transcript. Null while it
   * is in use.
   */
  disabledReason: string | null;
}

/** The patterns that apply to a repository besides the built-in rules. */
export interface RepoSecretPatternsResponse {
  /**
   * Whether the repository entry is yours, so that you may change its patterns in the Log Hub UI.
   * An access token can only read them.
   */
  canEdit: boolean;
  /** Patterns of the repository itself, the oldest first. */
  patterns: RepoSecretPatternRow[];
  /**
   * Patterns of the teams that have this repository and that its owner is a member of, also those
   * switched off. They can only be changed in the team.
   */
  teamPatterns: InheritedTeamPatternRow[];
}

/** One finding in the session. */
export interface SessionSecretFinding extends SecretOccurrence {
  /**
   * Identifies the value: the same value has the same id wherever it is found on this server. Null
   * when no value was recognised, only a file.
   */
  secretId: string | null;
  /**
   * Rule that found it, such as `jwt` or `private-key`; `team.<id>` and `repo.<id>` are patterns
   * set up by a team or for the repository.
   */
  ruleId: string;
  /**
   * Kind of rule. `preset`, `precise`: the format of a known kind of key. `private-key`: a private
   * key. `context`: recognised by the text around it, such as a password in a command. `keyword`: a
   * value that has the length and characters of a provider's keys and counts only because a word
   * that belongs to that provider, such as `mistral` or `DD_API_KEY`, stands shortly before it; the
   * least certain kind. `team`: a pattern set up by a team or for the repository. `key-file`: a key
   * file that is about to be committed to git. `secret-file-read`: a file known to hold secrets was
   * read, and no value was recognised in it.
   */
  category: string;
  /**
   * What can be shown of the value: its first 4 and last 2 characters and its length, or only the
   * rule and the length for a short one. For a private key its type, for a finding about a file
   * what the file name looks like or the file name.
   */
  mask: string;
  /**
   * For a key file, why it is as serious as it is: `public`, `remote` or `local` say what kind of
   * repository it is in, `other-repo` and `other-repo-local` that it belongs to another one,
   * `cert-bundle` that it probably holds only certificates. Null for other findings. Also null when
   * the session has no repository.
   */
  keyFileLevel: KeyFileLevel | null;
}

/** Findings of the secret audit in one session. */
export interface SessionSecretsResponse {
  /**
   * `pending` while a transcript of the session has never been searched, so that findings may be
   * missing; `scanned` afterwards.
   */
  status: 'scanned' | 'pending';
  /**
   * Version of the built-in rules the session was searched with; the current one when it was not
   * searched yet.
   */
  ruleSetVersion: number;
  /** Findings that are not marked as OK. */
  openCount: number;
  /** Findings that you marked as OK. */
  okCount: number;
  /** All findings, oldest first. */
  findings: SessionSecretFinding[];
  /**
   * Whether the repository of the session has a remote and is public. With several repositories the
   * most exposed one; null when the session has none.
   */
  repo: RepoExposure | null;
}

/** Findings of one rule in one kind of source. */
export interface TeamSecretAggregateRow {
  /**
   * Rule that found it, such as `jwt` or `private-key`; `team.<id>` and `repo.<id>` are patterns
   * set up by a team or for the repository.
   */
  ruleId: string;
  /**
   * Where in the sessions they were found. `prompt`: a user prompt. `model-text`: text written by
   * the model. `file-read`: a file attached to the conversation. `injected-meta`: context that
   * Claude Code added. `attachment`: another attachment. `into:<kind>`: the input of a tool.
   * `out-of:<kind>`: the output of a tool, where the kind is `shell`, `mcp`, `file-write`,
   * `file-read`, `web`, `subagent` or `other`. `other`: anything else.
   */
  source: string;
  /** Number of findings, those marked as OK included. */
  findings: number;
  /**
   * Number of different values among them. Findings about a file without a recognised value are not
   * counted.
   */
  distinctSecrets: number;
  /** Findings that the person concerned marked as OK. */
  markedOk: number;
  /** Number of members with such findings. */
  people: number;
}

/** Findings in the sessions of one member. */
export interface TeamSecretPersonRow {
  /** User id. */
  userId: number;
  /** Name of the member, or the email address when no name is set. */
  displayName: string;
  /** Number of findings, those marked as OK included. */
  findings: number;
  /**
   * Number of different values among them. Findings about a file without a recognised value are not
   * counted.
   */
  distinctSecrets: number;
  /** Findings that the member marked as OK. */
  markedOk: number;
}

/** The secret audit of a team in numbers. */
export interface TeamSecretAggregatesResponse {
  /** Numbers by rule and source, most findings first. Key files in git are included. */
  rows: TeamSecretAggregateRow[];
  /**
   * Numbers for every member, also those without findings. Missing unless you are the owner or a
   * manager of the team.
   */
  perPerson?: TeamSecretPersonRow[];
}

/** A regular expression for a key format of your own. */
export interface TeamSecretPatternRow {
  /**
   * Id of the pattern. Its findings have the rule `team.<id>`, or `repo.<id>` for a pattern of a
   * repository.
   */
  id: number;
  /** Unique among the patterns of the team or repository, upper and lower case being different. */
  name: string;
  /** JavaScript regular expression; the text it matches is reported as a secret. */
  regex: string;
  /** Severity of its findings: `critical`, `high`, `medium`, `low` or `info`. */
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

/** The patterns of a team. */
export interface TeamSecretPatternSet {
  /** Grows by one with every change of the team's patterns; 0 before the first one. */
  version: number;
  /** The patterns, the one created first at the top. */
  patterns: TeamSecretPatternRow[];
}

/** The patterns of a team, and how far they have been applied. */
export interface TeamSecretPatternsResponse extends TeamSecretPatternSet {
  /**
   * Progress of the search through the transcripts of the members' sessions in the team's
   * repositories; they are searched again after every change of the patterns.
   */
  rescan: {
    /** Transcripts that are searched with the current patterns. */
    done: number;
    /**
     * Transcripts to search, those of sub-agents counted separately. One that was uploaded and not
     * searched yet counts here, but not in `done`.
     */
    total: number;
  };
}

export interface TeamPatternTestResponse {
  ok: boolean;
  error?: TeamPatternError;
  results: TeamPatternExampleResult[];
}
