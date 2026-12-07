/**
 * Shared types and constants of the transcript secret audit (algorithm doc
 * `docs/knowledgebase/algorithms/secret-detection.md`).
 *
 * No type here ever carries a secret value: a detection holds a range into its field, a mask and
 * an HMAC fingerprint only.
 */

/**
 * Version of the built-in rule set (preset + Groups 0–3 + private keys). Bump it whenever a rule,
 * a filter or the merge order changes: the scan job re-scans every transcript whose stored
 * `rule_set_version` differs.
 */
export const SECRET_RULE_SET_VERSION = 1;

/** Tool families of FR-5. `other` is a tool that fits none of them. */
export type ToolFamily =
  | 'shell'
  | 'mcp'
  | 'file-write'
  | 'file-read'
  | 'web'
  | 'subagent'
  | 'other';

/** Where a field sits in the transcript (FR-5). */
export type SecretSource =
  | 'prompt'
  | 'file-read'
  | 'model-text'
  | 'injected-meta'
  | 'attachment'
  | 'other'
  | `into:${ToolFamily}`
  | `out-of:${ToolFamily}`;

/** Finding categories. `team`, `key-file` are produced by later parts of the audit. */
export type SecretCategory =
  | 'preset'
  | 'precise'
  | 'private-key'
  | 'context'
  | 'keyword'
  | 'team'
  | 'key-file'
  | 'secret-file-read';

export type SecretSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/**
 * One string field of a transcript line, labelled with its source.
 *
 * `text` shapes the detectors rely on:
 * - a `tool_use` input (`into:*`) is `JSON.stringify(input)`, so key names (detector 5, MCP
 *   arguments) stay visible; quotes inside it are escaped as `\"` and line breaks as `\n`;
 * - every other field is the plain text (a `tool_result` is its text parts joined by `\n`).
 *
 * `command` is the shell command of the tool call the field belongs to (for an `out-of:shell`
 * field, the command whose output `text` is); `filePath` is the file a file tool read or wrote.
 */
export interface ScanField {
  text: string;
  source: SecretSource;
  toolName?: string;
  mcpServer?: string;
  toolUseId?: string;
  messageId?: string;
  filePath?: string;
  command?: string;
  /** Index of the transcript line in the stored `logs.body` array (set by `extractFields`). */
  line?: number;
  /** The line's `timestamp`, when it has one (set by `extractFields`). */
  occurredAt?: string;
}

/** A team secret pattern as the scan runs it (FR-2b). */
export interface TeamPatternSpec {
  id: number;
  name: string;
  regex: string;
  severity: SecretSeverity;
}

/** What `detectSecrets` needs besides the fields. */
export interface DetectContext {
  /** HMAC-SHA256 key of the fingerprint: the `server_secrets` row `secret_fp_key`. */
  fpKey: Buffer;
  /** Enabled team patterns that apply to the transcript (rank with Group 1). */
  teamPatterns?: readonly TeamPatternSpec[];
  /**
   * The repo's secret-file list (Claude Code `Read(...)` globs, with or without the `Read(...)`
   * wrapper). A file read whose path matches and holds no found value is an `info`
   * `secret-file-read` finding.
   */
  secretFileGlobs?: readonly string[];
  /** Called once per team pattern that hit the per-transcript time limit in this call. */
  onTeamPatternTimeout?: (patternId: number) => void;
}

/** One finding. Holds no secret value. */
export interface Detection {
  ruleId: string;
  category: SecretCategory;
  severity: SecretSeverity;
  source: SecretSource;
  /** Index of the field in the `fields` array the detection came from. */
  fieldIndex: number;
  /** `[start, end)` of the value inside `fields[fieldIndex].text`. */
  range: [number, number];
  mask: string;
  /** First 16 hex chars of `fingerprint`; null for a finding with no value (a file read). */
  secretId: string | null;
  /** Full HMAC-SHA256 hex; never leaves the server. Null for a finding with no value. */
  fingerprint: string | null;
  /** The field's command (or file path) with every found value replaced by `[SECRET]`. */
  location: string | null;
  filePath?: string;
  /** The team pattern that found the value (category `team`). */
  teamPatternId?: number;
}
