import { AlertTriangle } from 'lucide-react';
import type { CostBreakdown } from '../../models/repositories';
import { costDiscrepancyHint } from '../lib/cost-hints';
import {
  costCoverageHint,
  costCoverageHintText,
  COVERAGE_VERDICT_TEXT,
  OTHER_COST_CAUSES_TEXT,
  type CostCoverageHint,
} from '../lib/cost-coverage-hint';
import { useSessionCoverageFacts } from '../hooks/useSessionOtelCoverage';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../ui/tooltip';

/**
 * The cost mismatch hint with the OTEL-coverage reasons (2026-12-10 otel-loss-waf-heal, FR-6,
 * wireframe `cost-mismatch-coverage-hint.svg`). Each piece fetches the session's coverage facts
 * only once it renders, i.e. only where a hint is shown; while they load, against an older
 * server, on an error or without a coverage reason it shows today's `costDiscrepancyHint`.
 */

/** The coverage hint of a breakdown for a rendered hint, or null (today's text). */
function useCoverageHint(
  telemetryCost: number | null,
  calculatedCost: number | null,
): CostCoverageHint | null {
  const facts = useSessionCoverageFacts(true);
  return costCoverageHint(facts, telemetryCost, calculatedCost);
}

function ReasonsBlock({ hint }: { hint: CostCoverageHint }) {
  return (
    <div data-testid="cost-coverage-reasons">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
        Telemetry is incomplete
      </div>
      <ul className="mt-0.5 flex flex-col gap-1">
        {hint.reasons.map((r) => (
          <li
            key={r.id}
            className="flex gap-1.5"
            data-testid={`cost-coverage-reason-${r.id}`}
          >
            <span
              aria-hidden="true"
              className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500"
            />
            <span>
              {r.text}
              {r.fix && (
                <span className="block text-muted-foreground">{r.fix}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function OtherCauses() {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
        Other possible causes
      </div>
      <p className="text-muted-foreground">{OTHER_COST_CAUSES_TEXT}</p>
    </div>
  );
}

/** The tooltip body of "* why the costs differ". */
function MismatchHintBody({
  breakdown,
  hint,
}: {
  breakdown: CostBreakdown;
  hint: CostCoverageHint | null;
}) {
  if (hint === null) {
    return (
      <>
        The shown cost is Log Hub&apos;s.{' '}
        {costDiscrepancyHint(breakdown.telemetryCost, breakdown.calculatedCost)}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-2" data-testid="cost-coverage-hint">
      <p>
        <span className="font-semibold">The shown cost is Log Hub&apos;s.</span>{' '}
        {hint.headline}
      </p>
      {!hint.verdict && <OtherCauses />}
      <ReasonsBlock hint={hint} />
      {hint.verdict && (
        <p
          className="rounded border border-green-200 bg-green-50 px-2 py-1 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-200"
          data-testid="cost-coverage-verdict"
        >
          {COVERAGE_VERDICT_TEXT}
        </p>
      )}
      {hint.verdict && <OtherCauses />}
    </div>
  );
}

/**
 * One muted line under a flagged mismatch; hovering it shows why the two figures differ and
 * what to do. The table variant adds the one-line coverage summary above it; the compact one
 * appends "— telemetry incomplete".
 */
export function MismatchNote({
  breakdown,
  variant,
}: {
  breakdown: CostBreakdown;
  variant: 'table' | 'compact';
}) {
  const hint = useCoverageHint(
    breakdown.telemetryCost,
    breakdown.calculatedCost,
  );
  return (
    <span className="flex flex-col gap-0.5">
      {hint !== null && variant === 'table' && (
        <span
          className="w-fit rounded bg-violet-500/10 px-1 text-[11px] leading-snug text-foreground/80"
          data-testid="cost-coverage-summary"
        >
          {hint.summary}
        </span>
      )}
      <TooltipProvider delayDuration={150}>
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              tabIndex={0}
              className="w-fit cursor-help text-[10px] leading-snug text-muted-foreground/70 underline decoration-dotted underline-offset-2"
              data-testid="cost-mismatch-note"
            >
              * why the costs differ
              {hint !== null &&
                variant === 'compact' &&
                ' — telemetry incomplete'}
            </span>
          </TooltipTrigger>
          <TooltipContent
            className="max-w-sm text-left"
            data-testid="cost-mismatch-note-hint"
          >
            <MismatchHintBody breakdown={breakdown} hint={hint} />
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </span>
  );
}

/** The amber discrepancy icon of the session header and the Summary cost tile. */
export function CostDiscrepancyIcon({
  breakdown,
}: {
  breakdown: CostBreakdown;
}) {
  const hint = useCoverageHint(
    breakdown.telemetryCost,
    breakdown.calculatedCost,
  );
  return (
    <span
      data-testid="cost-discrepancy-icon"
      title={
        hint !== null
          ? costCoverageHintText(hint)
          : costDiscrepancyHint(
              breakdown.telemetryCost,
              breakdown.calculatedCost,
            )
      }
      className="cursor-help"
    >
      <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />
    </span>
  );
}
