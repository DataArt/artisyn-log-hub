/**
 * Query-param parsing shared by the budget / spend routes (2026-11-05 budgets-threshold-alerts).
 * Only shape checks live here (400s); range clamping and time-zone validation stay in the
 * services, so every caller of a service gets the same rules.
 */
import { BadRequestException } from '@nestjs/common';
import { isBudgetPeriod } from './budget-scope';
import type { BudgetPeriod, SpendSessionsSlice } from './budgets.types';

const SPEND_SESSIONS_SLICES: readonly SpendSessionsSlice[] = [
  'model',
  'user',
  'repo',
  'branch',
  'subagent',
  'skill',
  'mcp',
  'tag',
  'day',
  'costly',
];

/** 400 for a `teamId` query param that is present but not a positive integer. */
export function assertPositiveTeamId(teamId: number | undefined): void {
  if (teamId !== undefined && teamId <= 0) {
    throw new BadRequestException('teamId must be a positive integer');
  }
}

/** The Spend period params: `period` (default `month`), `offset` (default 0, ≤ 0) and `tz`. */
export function parseSpendPeriodQuery(raw: {
  period?: string;
  offset?: string;
  tz?: string;
}): { period: BudgetPeriod; offset: number; tz: string } {
  const period =
    raw.period === undefined || raw.period === '' ? 'month' : raw.period;
  if (!isBudgetPeriod(period)) {
    throw new BadRequestException('period must be one of day, week, month');
  }
  let offset = 0;
  if (raw.offset !== undefined && raw.offset !== '') {
    if (!/^-?\d+$/.test(raw.offset)) {
      throw new BadRequestException('offset must be an integer ≤ 0');
    }
    offset = Number(raw.offset);
  }
  return { period, offset, tz: raw.tz ?? '' };
}

/**
 * The optional `tagKey` param of `spend` / `spend/sessions` (2026-11-24 otel-session-tags):
 * absent or empty = no tag slice. Tag keys are free-form, so nothing else is checked.
 */
export function parseSpendTagKey(raw: unknown): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string') {
    throw new BadRequestException('tagKey must be a single tag key');
  }
  return raw;
}

/**
 * The optional `split` param of `spend`, `reports/budget` and `reports/executive-summary`
 * (2026-12-11 effort-level-per-call): absent or empty = no split, `effort` = split each model
 * by effort level.
 */
export function parseEffortSplit(raw: unknown): boolean {
  if (raw === undefined || raw === '') return false;
  if (raw === 'effort') return true;
  throw new BadRequestException("split must be 'effort'");
}

/**
 * The optional `effort` param of `spend/sessions` (2026-12-11 effort-level-per-call): a level
 * name, or `none` for "not reported" (returned as `''`). Only valid with `slice=model`.
 */
export function parseSpendSessionsEffort(
  raw: unknown,
  slice: SpendSessionsSlice,
): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new BadRequestException(
      "effort must be a level name or 'none' (not reported)",
    );
  }
  if (slice !== 'model') {
    throw new BadRequestException('effort is only allowed with slice=model');
  }
  return raw === 'none' ? '' : raw;
}

/** The `spend/sessions` `slice` param. */
export function parseSpendSessionsSlice(
  slice: string | undefined,
): SpendSessionsSlice {
  const found = SPEND_SESSIONS_SLICES.find((s) => s === slice);
  if (!found) {
    throw new BadRequestException(
      `slice must be one of ${SPEND_SESSIONS_SLICES.join(', ')}`,
    );
  }
  return found;
}

/** A required ISO 8601 date param (`startDate` / `endDate`), as the other `reports/*` routes. */
export function parseRequiredDate(
  name: string,
  value: string | undefined,
): Date {
  if (!value) throw new BadRequestException(`${name} is required`);
  const date = new Date(value);
  if (isNaN(date.getTime())) {
    throw new BadRequestException(`${name} must be a valid ISO 8601 date`);
  }
  return date;
}
