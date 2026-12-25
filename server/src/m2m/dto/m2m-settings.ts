import type { RepoConfigJson, ToolMonitorCapture } from '../../database/schema';
import type { BudgetPeriod } from '../../logs/budgets/budgets.types';
import type { SecretSeverity } from '../../secrets/secret-types';

/**
 * Bodies of the settings routes, for the description of the API. They are not checked against these
 * types: the services check them with the same code as for the UI and answer 400.
 */

export interface M2mRepositorySettingsBody {
  /** The complete new settings, which replace the stored ones; null deletes the stored ones. */
  config: RepoConfigJson | null;
}

export interface M2mSessionRulesBody {
  /**
   * What the team sees of a session that no rule matches: `allow` shows it, `deny` hides it. A
   * session that a rule matches gets the opposite.
   */
  defaultPolicy: 'allow' | 'deny';
  /** The complete list, which replaces the stored one; at most 200 rules. */
  rules: M2mSessionRule[];
}

export interface M2mSessionRule {
  /**
   * Condition on the OpenTelemetry tags of a session: `key=value` or `key=*`, combined with `and`,
   * `or`, `not` and parentheses. At most 10000 characters.
   */
  expression: string;
}

export interface M2mToolMonitoringBody {
  /** True stops the monitoring of all tools of the repository; the list is kept. */
  paused: boolean;
  /** The complete list, which replaces the stored one; at most 100 tools. */
  tools: M2mMonitoredTool[];
}

export interface M2mMonitoredTool {
  /** Name of a command-line tool, such as `kubectl`, unique in the list; case does not matter. */
  name: string;
  /** False keeps the tool in the list without monitoring it. */
  enabled: boolean;
  /** `full` stores a call's arguments and output, `meta` only facts such as its time and exit code. */
  capture: ToolMonitorCapture;
}

export interface M2mBudgetBody {
  /** Length of a period. Each team and repository has at most one budget per length. */
  period: BudgetPeriod;
  /** US dollars per period: more than 0, at most 1000000, at most 2 decimals. */
  amountUsd: number;
  /**
   * Percent of the amount at which people are notified: 1 to 10 distinct whole numbers from 1 to
   * 200. `[75, 90, 100]` when absent, also when an existing budget is changed.
   */
  thresholds?: number[];
  /** IANA time zone, such as `Europe/Berlin`, in which periods start and end. */
  timeZone: string;
}

export interface M2mSecretPatternBody {
  /** Unique in the team or repository, at most 120 characters. */
  name: string;
  /**
   * JavaScript regular expression, at most 1000 characters, without backreferences and nested
   * quantifiers such as `(a+)+`.
   */
  regex: string;
  /** Severity of what the pattern finds. */
  severity: SecretSeverity;
  /** 1 to 50 texts in which the pattern must find a secret. Use made-up values, never a real one. */
  examplesMatch: string[];
  /** Up to 50 texts in which it must find none; none when absent. */
  examplesNoMatch?: string[];
}

export interface M2mSecretFilesBody {
  /**
   * The complete list of files that hold secrets, at most 200 entries: globs such as
   * `config/*.pem`, or `Read(…)` rules as in the settings of Claude Code.
   */
  patterns: string[];
}

export interface M2mSecretVisibilityBody {
  /** Whether everyone can read the repository on its host; null leaves it to the server's check. */
  isPublic: boolean | null;
}
