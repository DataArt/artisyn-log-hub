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

/** A budget: an amount per day, week or month for one repository or a whole team. */
export interface BudgetDto {
  /** Id of the budget, for the `budgetId` filter of the budget events. */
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
  /** Period and amount as text, such as `Monthly $50.00`. */
  label: string;
  /** The period that is running now. */
  currentPeriod: {
    /** First moment of the period, ISO 8601, inclusive. */
    start: string;
    /** End of the period, ISO 8601, exclusive: the start of the next one. */
    end: string;
  };
  /** Time the budget was created, ISO 8601. */
  createdAt: string;
  /** Time of the last change, ISO 8601; the creation time when there was none. */
  updatedAt: string;
}

/** Where the spend of a period is heading at its average rate so far. */
export interface BudgetForecast {
  /**
   * Average spend per `unit` so far, in millionths of a US dollar: the spend divided by the elapsed
   * days or hours, the running one included. Can have decimals.
   */
  burnRateMicrosPerUnit: number;
  /**
   * Expected spend at the end of the period in millionths of a US dollar, if the rate stays the
   * same. For a past period: what was spent.
   */
  forecastMicros: number;
  /**
   * Spend so far as a percentage of the budget amount; above 100 when it is exceeded. Null without
   * a budget.
   */
  percentUsed: number | null;
  /**
   * Days or hours, see `unit`, until the budget amount is reached at this rate; can lie after the
   * end of the period. Null without a budget, for a past period, and when `status` is not `ok`.
   */
  unitsLeft: number | null;
  /**
   * `exceeded`: the spend has reached the budget amount. `no-rate`: nothing was spent yet, so there
   * is nothing to extrapolate. `ok`: anything else; without a budget the status is never
   * `exceeded`.
   */
  status: 'ok' | 'exceeded' | 'no-rate';
  /**
   * True when the period is still running and the forecast is above the budget amount. Always false
   * without a budget.
   */
  overspendRisk: boolean;
  /** Unit of the rate and of `unitsLeft`: `hour` for a daily period, else `day`. */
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

/** One row of a slice: the sessions that share a value, and what they cost. */
export interface SpendSliceRow {
  /**
   * Identifies the row; pass it as `key` to list its sessions. Usually the value itself: model id,
   * email address, repository URL, branch, name of a sub-agent, skill or MCP server, or tag value.
   * Rows without such a value have fixed keys, such as `__utility__` (utility calls), `__main__`
   * (the main agent), `__untagged__` (sessions without the tag) and `__not_reported__` (spend that
   * cannot be attributed).
   */
  key: string;
  /**
   * Readable name of the row: `owner/name` for a repository, `Not reported` for `__not_reported__`;
   * otherwise mostly the same as `key`.
   */
  label: string;
  /**
   * Sessions with a part in this row; a sub-agent counts as part of its session. A session can be
   * in several rows.
   */
  sessions: number;
  /** Cost of this row in millionths of a US dollar. */
  micros: number;
  /** Part of the whole spend of the period, 0 to 1. 0 when nothing was spent. */
  share: number;
  /**
   * Effort level of the calls in this row, null when none was reported. Only in the model slice and
   * only with `split=effort`; one model then has a row per level, all with the same `key`, and a
   * session counts in each level it used.
   */
  effort?: string | null;
}

/** The spend of the period split by one property. */
export interface SpendSlice {
  /**
   * What the spend is split by. `subagent` tells the main agent and the types of sub-agents apart;
   * `tag` is present only on the spend routes, when their `tagKey` is given.
   */
  kind: SpendSliceKind;
  /** The session tag it is split by. Only for the kind `tag`. */
  tagKey?: string;
  /**
   * The rows, costliest first; `Not reported`, the spend that cannot be attributed, comes last. In
   * the tag slice a session with several values counts in full in each, so the rows can add up to
   * more than the spend.
   */
  rows: SpendSliceRow[];
}

/** A session with its whole cost, sub-agents and utility calls included. */
export interface SpendSessionDto {
  /** Id that Claude Code gave the session. */
  sessionId: string;
  /**
   * Id of the repository the session was counted under; for a team it is the repository id of the
   * member who ran the session.
   */
  repoId: number | null;
  /** The team of the request, null when you asked for your own spend. */
  teamId: number | null;
  /** Start of the session, ISO 8601. */
  startTime: string;
  /** Email address of the user who ran the session. */
  userEmail: string;
  /** Git branch of the session, null when unknown. */
  branch: string | null;
  /** Whole cost of the session in millionths of a US dollar. */
  micros: number;
  /**
   * Where the cost comes from; when both are known, the larger one is used. `hook`: computed by Log
   * Hub from the transcripts. `otel`: reported by Claude Code through OpenTelemetry. `none`: no
   * cost is known, for example because a model has no price; the session counts as 0.
   */
  source: 'hook' | 'otel' | 'none';
  /**
   * First prompt of the session, not shortened, but without what an IDE added about opened files;
   * when it held nothing else, the name of that file. Not null in practice, because sessions
   * without a prompt are not counted.
   */
  firstPrompt: string | null;
  /**
   * How unusual the cost is, only in a list of costly sessions: 2 for at least two standard
   * deviations above the mean of the period, 3 for at least three.
   */
  level?: 2 | 3;
}

/** The spend of one day, or of one hour of a daily period. */
export interface SpendDailyBucket {
  /**
   * The day as `YYYY-MM-DD`, or the hour as `HH` for a daily period, in the time zone of the
   * answer.
   */
  key: string;
  /**
   * Cost of the sessions that started then, in millionths of a US dollar. 0 for days that have not
   * come yet.
   */
  micros: number;
  /**
   * True when the spend is at least twice the average per elapsed day or hour of the period. Never
   * true while only one has elapsed.
   */
  anomaly: boolean;
  /**
   * The spend divided by the average per elapsed day or hour: 2 is twice the average. 0 when
   * nothing was spent in the period.
   */
  ratioToAverage: number;
}

/** The spend of one period. */
export interface SpendView {
  /**
   * True when you see only your own spend, as a member of a team with restricted access who is not
   * its owner or a manager. Then `forecast` and `previous` are null, and `daily`, `slices` and
   * `costlySessions` are empty.
   */
  restricted: boolean;
  /** Length of the period: a calendar day, a week from Monday or a calendar month. */
  period: BudgetPeriod;
  /**
   * Which period this is: 0 is the running one, -1 the one before it. A value below -400 in the
   * request is answered as -400.
   */
  offset: number;
  /**
   * IANA time zone in which the period starts and ends: that of the budget, else the one of the
   * request.
   */
  timeZone: string;
  /** First moment of the period, ISO 8601, inclusive. */
  periodStart: string;
  /** End of the period, ISO 8601, exclusive: the start of the next one. */
  periodEnd: string;
  /** True for the period that is running now. */
  isCurrent: boolean;
  /**
   * Days of the period that have begun, today included; hours for a daily period. For a past period
   * the same as `totalUnits`.
   */
  elapsedUnits: number;
  /** Days in the period; hours for a daily period, which are 23 or 25 when the clocks change. */
  totalUnits: number;
  /**
   * The budget with this period length, null when there is none. When `restricted` is true: only if
   * your own spend alone exceeds its amount, else null.
   */
  budget: BudgetDto | null;
  /** Whether you may change the budgets of this repository or team in the Log Hub UI. */
  canManage: boolean;
  /**
   * Cost of all sessions of the period in millionths of a US dollar. Sessions without a known cost
   * count as 0, see `unpricedTrees`.
   */
  spendMicros: number;
  /** Sessions that started in the period; sub-agents are not counted separately. */
  sessions: number;
  /**
   * Sessions whose cost is not known and that count as 0, for example because a model has no price.
   */
  unpricedTrees: number;
  /**
   * Sessions for which Log Hub has only OpenTelemetry data and no transcript. They are part of
   * `sessions` and of the spend.
   */
  otelOnlyTrees: number;
  /** Forecast for the period; also present without a budget. Null when `restricted` is true. */
  forecast: BudgetForecast | null;
  /**
   * The whole period before this one. Null when `restricted` is true, and for the oldest period
   * that can be asked for.
   */
  previous: {
    /** Cost of its sessions in millionths of a US dollar. */
    spendMicros: number;
    /** That cost as a percentage of the amount of today's budget. Null without a budget. */
    percentOfCurrentAmount: number | null;
  } | null;
  /**
   * One entry for every day of the period, or every hour of a daily period, in order; also for
   * those without spend and those still to come. On the day the clocks go back, the hour that comes
   * twice is one entry.
   */
  daily: SpendDailyBucket[];
  /**
   * The spend split in several ways: by model, user, repository, branch, sub-agent, skill and MCP
   * server, and by a session tag when `tagKey` is given.
   */
  slices: SpendSlice[];
  /**
   * Keys of the session tags used in the period, in alphabetical order: the values for `tagKey`.
   */
  tagKeys: string[];
  /**
   * Sessions that cost unusually much for this period. Needs at least 5 sessions with a known cost;
   * with fewer the numbers are 0 and the list is empty. The list is also empty when no session
   * stands out.
   */
  costlySessions: {
    /**
     * Mean cost of the sessions with a known cost, in millionths of a US dollar. Can have
     * decimals.
     */
    mean: number;
    /** Standard deviation of these costs, in millionths of a US dollar. Can have decimals. */
    sigma: number;
    /**
     * Sessions that cost at least two standard deviations more than the mean, costliest first.
     */
    items: SpendSessionDto[];
  };
  /**
   * Thresholds of the budget that the spend has reached, in percent, ascending. Empty without a
   * budget.
   */
  crossedThresholds: number[];
}

/** `spend/sessions` `slice` param: a slice kind, an anomaly day or the costly list. */
export type SpendSessionsSlice = SpendSliceKind | 'day' | 'costly';

/** The sessions behind a row of the spend answer. */
export interface SpendSessionsResult {
  /** The sessions, costliest first, at most 200. Empty when nothing matches. */
  sessions: SpendSessionDto[];
  /** True when more than 200 sessions matched and the cheaper ones were left out. */
  truncated: boolean;
}

/** The spend added up to the end of one day or hour. */
export interface BudgetBurnPoint {
  /**
   * The day as `YYYY-MM-DD`, or the hour as `HH` for a daily period, in the time zone of the
   * period.
   */
  key: string;
  /**
   * Cost since the start of the period up to and including this day or hour, in millionths of a US
   * dollar.
   */
  cumulativeMicros: number;
}

/** How the spend of the running period adds up, compared with the period before it. */
export interface BudgetBurnView {
  /**
   * The budget that is shown: the requested one, else the one with the longest period. Null when
   * there is none; the running calendar month is shown then.
   */
  budget: BudgetDto | null;
  /** All budgets of this repository or team, whichever is shown. */
  budgets: BudgetDto[];
  /**
   * True when a filter by branch or user left out sessions of the period, so that `points` holds
   * less than the whole spend.
   */
  filtered: boolean;
  /** First moment of the period, ISO 8601, inclusive. */
  periodStart: string;
  /** End of the period, ISO 8601, exclusive: the start of the next one. */
  periodEnd: string;
  /** The added-up spend for every day or hour that has begun, in order. Follows the filters. */
  points: BudgetBurnPoint[];
  /**
   * Expected spend at the end of the period in millionths of a US dollar, whatever the filters.
   * Null without a budget.
   */
  forecastMicros: number | null;
  /**
   * The added-up spend of the whole period before this one, day by day or hour by hour. Follows the
   * filters.
   */
  previousCumulative: BudgetBurnPoint[];
  /**
   * The days or hours, as in the `key` of a point, that cost at least twice the average of the
   * elapsed ones, whatever the filters.
   */
  anomalyKeys: string[];
  /** Whole spend of the period so far in millionths of a US dollar, whatever the filters. */
  spendMicros: number;
}

/** One period of a budget. */
export interface BudgetReportPeriod {
  /** First moment of the period, ISO 8601, inclusive. */
  start: string;
  /** End of the period, ISO 8601, exclusive: the start of the next one. */
  end: string;
  /** True for the period that is running now. */
  isCurrent: boolean;
  /** Cost of the sessions that started in the period, in millionths of a US dollar. */
  spendMicros: number;
  /** Spend as a percentage of today's budget amount; above 100 when it is exceeded. */
  percentUsed: number;
  /** Forecast for the running period, null for a past one. */
  forecast: BudgetForecast | null;
  /** Thresholds of the budget that the spend has reached, in percent, ascending. */
  crossedThresholds: number[];
  /**
   * Days, as `YYYY-MM-DD`, that cost at least twice the average of the elapsed ones; for a daily
   * budget the hours, as `HH`.
   */
  anomalyDays: string[];
}

/** The budgets of a repository or team over a range of dates. */
export interface BudgetReport {
  /** One entry per budget. Empty when none is set. */
  budgets: {
    /** The budget as it is set today. */
    budget: BudgetDto;
    /**
     * Every period of the budget that overlaps the requested dates, newest first. A period counts
     * whole, also the days outside these dates.
     */
    periods: BudgetReportPeriod[];
    /**
     * The spend of all these periods together, split by model, user, repository and so on: the 5
     * costliest rows of each, plus `Not reported`.
     */
    topSlices: SpendSlice[];
  }[];
  /**
   * Only when there is no budget: the spend of each calendar month that overlaps the requested
   * dates, newest first. Null otherwise.
   */
  noBudgetPeriods:
    | {
        /** First moment of the month, ISO 8601, inclusive. */
        start: string;
        /** End of the month, ISO 8601, exclusive: the start of the next one. */
        end: string;
        /** Cost of the sessions that started in the month, in millionths of a US dollar. */
        spendMicros: number;
      }[]
    | null;
}

/** One event in the life of a budget. */
export interface BudgetEventDto {
  /** Id of the event; newer events have higher ids. */
  id: number;
  /** Time of the event, ISO 8601. */
  createdAt: string;
  /**
   * Email address, at that time, of the user who made the change. Null for what Log Hub did itself,
   * such as noticing a crossed threshold or sending an email.
   */
  actorEmail: string | null;
  /** Id of the budget, null when it has been deleted since. */
  budgetId: number | null;
  /** Period and amount of the budget at the time of the event, such as `Monthly $50.00`. */
  budgetLabel: string;
  /** True when the budget does not exist any more. */
  budgetDeleted: boolean;
  /**
   * `created`, `edited`, `deleted`; `threshold_crossed`: the spend reached a threshold;
   * `threshold_superseded`: a threshold was crossed, but a higher one was crossed at the same time
   * or before, so no notice was made for it; `email_sent`, `email_failed`; `email_skipped`: no
   * email, because sending mail is not set up on the server.
   */
  eventType: string;
  /**
   * Depends on `eventType`:
   *
   * - `created` has `after`, `deleted` has `before`, `edited` has both: the settings as
   *   `{ period, amountMicros, thresholds, timeZone }`
   * - `threshold_crossed`: `threshold` in percent, `spendMicros` in millionths of a US dollar and
   *   `periodStart`; `threshold_superseded` also `supersededBy`, the higher threshold
   * - `email_sent` and `email_failed`: `noticeId` and `recipientEmail`, a failed one also `error`;
   *   `email_skipped`: `noticeId`
   */
  details: Record<string, unknown>;
}

/** Where to read the spend that a notice is about. */
export interface BudgetNoticeLink {
  /** Team of the budget. Missing for your own budget. */
  teamId?: number;
  /**
   * Repository of the budget. Missing for a budget of a whole team, and when Log Hub has no such
   * repository any more.
   */
  repoId?: number;
  /** Period length of the budget: the `period` of the spend route. */
  period: BudgetPeriod;
  /**
   * The `offset` of the spend route for the period of the notice, counted from now: 0 is the
   * running period, -1 the one before it.
   */
  offset: number;
}

/** A notice that the spend has reached a threshold of a budget. */
export interface BudgetNoticeDto {
  /** Id of the notice; newer notices have higher ids. */
  id: number;
  /** Time Log Hub noticed the crossing, ISO 8601. */
  createdAt: string;
  /** Whether you have marked it as read. Other recipients have their own mark. */
  read: boolean;
  /** The threshold that was reached, in percent of the budget amount. */
  threshold: number;
  /** Spend at that time in millionths of a US dollar; it may have grown since. */
  spendMicros: number;
  /** Amount of the budget at that time in millionths of a US dollar. */
  amountMicros: number;
  /** Period and amount of the budget at that time, such as `Monthly $50.00`. */
  budgetLabel: string;
  /**
   * What the budget covers: `owner/name` for your own repository, `<team> / <owner/name>` for one
   * of a team, or the team name.
   */
  scopeLabel: string;
  /** Length of the budget's period: a calendar day, a week from Monday or a calendar month. */
  period: BudgetPeriod;
  /** First moment of the period in which the threshold was reached, ISO 8601, inclusive. */
  periodStart: string;
  /** End of that period, ISO 8601, exclusive. */
  periodEnd: string;
  /** Parameters that open the spend of that period. */
  link: BudgetNoticeLink;
}
