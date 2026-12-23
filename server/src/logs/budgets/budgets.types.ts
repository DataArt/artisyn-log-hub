/**
 * Budget, spend and notice types (2026-11-05 budgets-threshold-alerts, API changes + DD-21).
 * The client mirrors the DTOs in `client/src/viewer/api.ts`.
 */
import type { budgets } from '../../database/schema';

/** One `budgets` row as Drizzle selects it. */
export type BudgetRow = typeof budgets.$inferSelect;

export type BudgetPeriod = 'day' | 'week' | 'month';

export type BudgetScopeKind = 'repo' | 'team-repo' | 'team';

/** `budget_events.event_type` (DD-11). */
export type BudgetEventType =
  | 'created'
  | 'edited'
  | 'deleted'
  | 'threshold_crossed'
  | 'threshold_superseded'
  | 'email_sent'
  | 'email_skipped'
  | 'email_failed';

/** The `before` / `after` of an `edited` event (DD-11). */
export interface BudgetSnapshot {
  period: BudgetPeriod;
  amountMicros: number;
  thresholds: number[];
  timeZone: string;
}

/**
 * One budget period resolved in its time zone (DD-6). `unit` is `hour` for a day period and
 * `day` for week / month. A past period has `elapsedUnits = totalUnits`.
 */
export interface PeriodBounds {
  start: Date;
  end: Date;
  isCurrent: boolean;
  elapsedUnits: number;
  totalUnits: number;
  unit: 'day' | 'hour';
  offset: number;
  period: BudgetPeriod;
  timeZone: string;
}

/** Create / update body, validated by `validateBudgetInput` (DD-12). */
export interface BudgetInput {
  /** Length of a period. A team or repository has at most one budget per length. */
  period: BudgetPeriod;
  /** US dollars per period, greater than 0, at most 2 decimals. */
  amountUsd: number;
  /** Percent of the amount at which people are notified, distinct, ascending. */
  thresholds: number[];
  /** IANA time zone, such as `Europe/Berlin`, in which periods start and end. */
  timeZone: string;
}

export interface BudgetDto {
  id: number;
  /**
   * What the budget covers. `repo`: one user's sessions of one repository. `team-repo`: the
   * sessions of a team's members in one repository. `team`: those in all repositories of the team.
   */
  scopeKind: BudgetScopeKind;
  /** Length of a period: a calendar day, a week from Monday or a calendar month. */
  period: BudgetPeriod;
  /** Amount per period in millionths of a US dollar: 50 USD is 50000000. */
  amountMicros: number;
  /** Percent of the amount at which people are notified, ascending. */
  thresholds: number[];
  /** IANA time zone in which periods start and end. */
  timeZone: string;
  /** Period and amount as the UI shows them, such as `Monthly $50.00`. */
  label: string;
  /** The period that is running now, ISO 8601: `start` belongs to it, `end` is the next one's start. */
  currentPeriod: { start: string; end: string };
  /** Time the budget was created, ISO 8601. */
  createdAt: string;
  /** Time of the last change, ISO 8601; the creation time when there was none. */
  updatedAt: string;
}

export interface BudgetForecast {
  burnRateMicrosPerUnit: number;
  forecastMicros: number;
  percentUsed: number | null;
  unitsLeft: number | null;
  status: 'ok' | 'exceeded' | 'no-rate';
  overspendRisk: boolean;
  unit: 'day' | 'hour';
}

export type SpendSliceKind =
  | 'model'
  | 'user'
  | 'repo'
  | 'branch'
  | 'subagent'
  | 'skill'
  | 'mcp'
  /**
   * Fan-out slice by one session tag key — only when `tagKey` is sent (2026-11-24
   * otel-session-tags); never in the default slice list.
   */
  | 'tag';

export interface SpendSliceRow {
  key: string;
  label: string;
  sessions: number;
  micros: number;
  share: number;
  /**
   * Only on `model` rows under `split=effort` (2026-12-11 effort-level-per-call): the effort
   * level of this (model, level) row; null = not reported. Several rows then share one `key`
   * (the model), and a tree counts in each level row it ran at (session counts fan out).
   */
  effort?: string | null;
}

export interface SpendSlice {
  kind: SpendSliceKind;
  /** Only on a `tag` slice: the tag key it is sliced by. */
  tagKey?: string;
  rows: SpendSliceRow[];
}

export interface SpendSessionDto {
  sessionId: string;
  repoId: number | null;
  teamId: number | null;
  startTime: string;
  userEmail: string;
  branch: string | null;
  micros: number;
  source: 'hook' | 'otel' | 'none';
  firstPrompt: string | null;
  level?: 2 | 3;
}

export interface SpendDailyBucket {
  key: string;
  micros: number;
  anomaly: boolean;
  ratioToAverage: number;
}

export interface SpendView {
  restricted: boolean;
  period: BudgetPeriod;
  offset: number;
  timeZone: string;
  periodStart: string;
  periodEnd: string;
  isCurrent: boolean;
  elapsedUnits: number;
  totalUnits: number;
  budget: BudgetDto | null;
  canManage: boolean;
  spendMicros: number;
  sessions: number;
  unpricedTrees: number;
  otelOnlyTrees: number;
  forecast: BudgetForecast | null;
  previous: {
    spendMicros: number;
    percentOfCurrentAmount: number | null;
  } | null;
  daily: SpendDailyBucket[];
  slices: SpendSlice[];
  /** Distinct session tag keys on the period's root sessions in scope, sorted (2026-11-24). */
  tagKeys: string[];
  costlySessions: { mean: number; sigma: number; items: SpendSessionDto[] };
  crossedThresholds: number[];
}

/** `spend/sessions` `slice` param: a slice kind, an anomaly day or the costly list. */
export type SpendSessionsSlice = SpendSliceKind | 'day' | 'costly';

export interface SpendSessionsResult {
  sessions: SpendSessionDto[];
  truncated: boolean;
}

export interface BudgetBurnPoint {
  key: string;
  cumulativeMicros: number;
}

export interface BudgetBurnView {
  budget: BudgetDto | null;
  budgets: BudgetDto[];
  filtered: boolean;
  periodStart: string;
  periodEnd: string;
  points: BudgetBurnPoint[];
  forecastMicros: number | null;
  previousCumulative: BudgetBurnPoint[];
  anomalyKeys: string[];
  spendMicros: number;
}

export interface BudgetReportPeriod {
  start: string;
  end: string;
  isCurrent: boolean;
  spendMicros: number;
  percentUsed: number;
  forecast: BudgetForecast | null;
  crossedThresholds: number[];
  anomalyDays: string[];
}

export interface BudgetReport {
  budgets: {
    budget: BudgetDto;
    periods: BudgetReportPeriod[];
    topSlices: SpendSlice[];
  }[];
  noBudgetPeriods: { start: string; end: string; spendMicros: number }[] | null;
}

export interface BudgetEventDto {
  id: number;
  createdAt: string;
  actorEmail: string | null;
  budgetId: number | null;
  budgetLabel: string;
  budgetDeleted: boolean;
  eventType: string;
  details: Record<string, unknown>;
}

export interface BudgetNoticeLink {
  teamId?: number;
  repoId?: number;
  period: BudgetPeriod;
  offset: number;
}

export interface BudgetNoticeDto {
  id: number;
  createdAt: string;
  read: boolean;
  threshold: number;
  spendMicros: number;
  amountMicros: number;
  budgetLabel: string;
  scopeLabel: string;
  period: BudgetPeriod;
  periodStart: string;
  periodEnd: string;
  link: BudgetNoticeLink;
}
