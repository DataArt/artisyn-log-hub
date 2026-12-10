import { costMismatch } from '@loghub/pricing';
import type { OtelCoverageFacts } from '../../models/repositories';
import { formatCost } from './format';

/**
 * The OTEL-coverage part of the cost mismatch hint (2026-12-10 otel-loss-waf-heal, FR-6,
 * wireframe `cost-mismatch-coverage-hint.svg`): the coverage facts of the session tree
 * (`GET …/otel-coverage`) turned into the reasons the telemetry total is short, each with what
 * the user can do, and the verdict whether the missing calls explain the difference.
 *
 * Pure, so every surface (Info note, Summary tile, header / Summary icons) says the same.
 */

/** The fix shared by every reason on the hook's side (missing, unconfirmed, failed chunks). */
const HOOK_UPLOADS_FIX = "Check the hook's failed uploads (hook status).";
const SETUP_FIX = 'Set up OTEL before starting a session.';

/** The causes today's hint names; kept under "Other possible causes". */
export const OTHER_COST_CAUSES_TEXT =
  "Claude Code doesn't know this model and priced it as another one (update Claude Code), " +
  'or the Log Hub price is outdated (check Admin → Model Pricing).';

export const COVERAGE_VERDICT_TEXT =
  'The missing calls explain the difference — trust the calculated cost.';

export interface CoverageReason {
  id:
    | 'started-late'
    | 'first-calls-missing'
    | 'no-otel'
    | 'missing-after'
    | 'unconfirmed'
    | 'failed-chunks';
  text: string;
  /** What the user can do; absent when a later reason of the same group names it. */
  fix?: string;
}

export interface CostCoverageHint {
  /** "Claude Code reported $A, Log Hub computed $B." */
  headline: string;
  reasons: CoverageReason[];
  /** The missing calls account for `calculated − telemetry` within the mismatch tolerance. */
  verdict: boolean;
  /** The one-line summary under the Info table ("Telemetry incomplete: …"). */
  summary: string;
}

function micros(value: string | null | undefined): bigint {
  if (value == null || value === '') return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

function usd(m: bigint): number {
  return Number(m) / 1_000_000;
}

function calls(n: number): string {
  return `${n.toLocaleString('en-US')} call${n === 1 ? '' : 's'}`;
}

function callsWithCost(n: number, costMicros: bigint): string {
  return `${calls(n)} (${formatCost(usd(costMicros))})`;
}

/** Local `HH:MM`. */
function clock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** A gap as `1 h 10 min`, `25 min`, `2 d 3 h`; under a minute → `under a minute`. */
export function formatGap(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60_000);
  if (totalMin < 1) return 'under a minute';
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return mins > 0 ? `${hours} h ${mins} min` : `${hours} h`;
  return `${mins} min`;
}

/**
 * The coverage hint, or `null` when today's hint applies: no facts (loading, older server,
 * incomplete call data), a side unknown, telemetry ≥ calculated, or no coverage reason.
 */
export function costCoverageHint(
  facts: OtelCoverageFacts | null | undefined,
  telemetryCost: number | null | undefined,
  calculatedCost: number | null | undefined,
): CostCoverageHint | null {
  if (facts == null || telemetryCost == null || calculatedCost == null)
    return null;
  if (calculatedCost <= telemetryCost) return null;

  const before = facts.transcriptCallsMissingFromOtel.beforeOtelStart;
  const after = facts.transcriptCallsMissingFromOtel.afterOtelStart;
  const unconfirmed = facts.unconfirmedRealtimeCalls;
  const beforeCost = micros(before.costUsdMicros);
  const afterCost = micros(after.costUsdMicros);
  const unconfirmedCost = micros(unconfirmed.costUsdMicros);
  // Unconfirmed realtime calls are a subset of `afterOtelStart`: shown on their own line, the
  // rest of `afterOtelStart` on another, so no call is counted twice.
  const otherAfterCalls = Math.max(0, after.calls - unconfirmed.calls);
  const otherAfterCost =
    afterCost > unconfirmedCost ? afterCost - unconfirmedCost : 0n;

  const reasons: CoverageReason[] = [];
  const summaryParts: string[] = [];
  const late = facts.otelStartedLate;
  if (before.calls > 0) {
    if (late) {
      const gap = formatGap(
        Date.parse(late.otelStartAt) - Date.parse(late.firstCallAt),
      );
      reasons.push({
        id: 'started-late',
        text: `OTEL started at ${clock(late.otelStartAt)}, ${gap} after the session; ${callsWithCost(before.calls, beforeCost)} before that are not in telemetry.`,
        fix: SETUP_FIX,
      });
      summaryParts.push(`OTEL started ${gap} late`);
    } else if (facts.failedOtelChunks > 0 || facts.otelStartAt != null) {
      // Chunks failed: the gap may be theirs, so no "OTEL started late" claim.
      reasons.push({
        id: 'first-calls-missing',
        text: `Telemetry is missing for the first ${callsWithCost(before.calls, beforeCost)}.`,
      });
    } else {
      reasons.push({
        id: 'no-otel',
        text: `No OTEL data reached Log Hub for this session; ${callsWithCost(before.calls, beforeCost)} are not in telemetry.`,
        fix: SETUP_FIX,
      });
    }
  }
  const hookGroupStart = reasons.length;
  if (otherAfterCalls > 0) {
    reasons.push({
      id: 'missing-after',
      text: `${before.calls > 0 ? `${otherAfterCalls.toLocaleString('en-US')} more` : otherAfterCalls.toLocaleString('en-US')} call${otherAfterCalls === 1 ? '' : 's'} (${formatCost(usd(otherAfterCost))}) after OTEL started ${otherAfterCalls === 1 ? 'is' : 'are'} missing from telemetry.`,
    });
  }
  if (unconfirmed.calls > 0) {
    reasons.push({
      id: 'unconfirmed',
      text: `${unconfirmed.calls.toLocaleString('en-US')} realtime call${unconfirmed.calls === 1 ? '' : 's'} (${formatCost(usd(unconfirmedCost))}) ${unconfirmed.calls === 1 ? 'was' : 'were'} never confirmed by a chunk.`,
    });
  }
  if (facts.failedOtelChunks > 0) {
    const k = facts.failedOtelChunks;
    reasons.push({
      id: 'failed-chunks',
      text: `${k.toLocaleString('en-US')} OTEL chunk${k === 1 ? '' : 's'} failed to upload.`,
    });
  }
  // The hook-side reasons share one fix, named once under the last of them; the neutral
  // first-calls reason joins that group (its likely cause is a failed chunk).
  const firstNeutral = reasons[0]?.id === 'first-calls-missing';
  if (reasons.length > hookGroupStart || firstNeutral) {
    reasons[reasons.length - 1].fix ??= HOOK_UPLOADS_FIX;
  }
  if (reasons.length === 0) return null;

  const missingCalls = before.calls + after.calls;
  if (missingCalls > 0)
    summaryParts.push(
      `${callsWithCost(missingCalls, beforeCost + afterCost)} not in telemetry`,
    );
  if (facts.failedOtelChunks > 0)
    summaryParts.push(
      `${facts.failedOtelChunks} OTEL chunk${facts.failedOtelChunks === 1 ? '' : 's'} failed`,
    );

  return {
    headline: `Claude Code reported ${formatCost(telemetryCost)}, Log Hub computed ${formatCost(calculatedCost)}.`,
    reasons,
    verdict: !costMismatch(
      telemetryCost + usd(beforeCost + afterCost),
      calculatedCost,
    ),
    summary: `Telemetry incomplete: ${summaryParts.join(' · ')}`,
  };
}

/** The whole hint as plain text, for a `title` attribute (header / Summary icons). */
export function costCoverageHintText(hint: CostCoverageHint): string {
  const reasons = hint.reasons
    .map((r) => (r.fix ? `• ${r.text} ${r.fix}` : `• ${r.text}`))
    .join('\n');
  const incomplete = `Telemetry is incomplete:\n${reasons}`;
  const other = `Other possible causes: ${OTHER_COST_CAUSES_TEXT}`;
  const body = hint.verdict
    ? [incomplete, COVERAGE_VERDICT_TEXT, other]
    : [other, incomplete];
  return [`The shown cost is Log Hub's. ${hint.headline}`, ...body].join(
    '\n\n',
  );
}
