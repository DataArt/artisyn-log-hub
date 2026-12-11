/**
 * Session Info tab — "By effort level" and "By model × effort" (2026-12-11
 * effort-level-per-call, FR-3 / FR-7 / FR-9; wireframe `session-info-effort.svg`). Every number
 * comes from the server route `GET …/sessions/:sessionId/effort`, never from the transcript: the
 * per-level costs are the server's split of the session cost, so the Total row equals the
 * "Calculated total" of Tokens & Cost above. The above-default hint shows only when the server
 * sends `aboveDefault`.
 */
import { useState } from 'react';
import type {
  RepositorySession,
  SessionEffortLevel,
  SessionEffortPart,
  SessionEffortResponse,
} from '../../../../models/repositories';
import { formatCost } from '../../../lib/format';
import { cn } from '../../../lib/cn';
import { Skeleton } from '../../../ui/skeleton';
import { formatInt } from './log-parser';
import { CollapsibleSection } from './session-info-primitives';
import { useSessionEffort } from './use-session-effort';
import {
  EffortAboveDefaultHint,
  EffortLevelCell,
  SessionInfoEffortModels,
} from './SessionInfoEffortModels';

type Stream = 'lead' | 'subagents' | 'other';

const STREAM_LABEL: Record<Stream, string> = {
  lead: 'Lead',
  subagents: 'Sub-agents',
  other: 'Utility & other',
};

interface LevelRow {
  stream: Stream | 'all';
  effort: string | null;
  calls: number;
  outputTokens: number;
  cost: number | null;
}

/** Cost difference below which two dollar figures print the same (4 decimals). */
const COST_EPSILON = 0.00005;

function hasData(p: {
  calls: number;
  outputTokens: number;
  cost: number | null;
}) {
  return p.calls > 0 || p.outputTokens > 0 || Math.abs(p.cost ?? 0) > 1e-9;
}

/** Utility calls and the old-sub-agent OTEL excess: total − lead − sub-agents. */
function otherPart(l: SessionEffortLevel): LevelRow {
  const cost =
    l.total.cost === null
      ? null
      : l.total.cost - (l.lead.cost ?? 0) - (l.subagents.cost ?? 0);
  return {
    stream: 'other',
    effort: l.effort,
    calls: l.total.calls - l.lead.calls - l.subagents.calls,
    outputTokens:
      l.total.outputTokens - l.lead.outputTokens - l.subagents.outputTokens,
    cost: cost !== null && Math.abs(cost) < 1e-9 ? 0 : cost,
  };
}

function partRow(
  stream: Stream,
  effort: string | null,
  p: SessionEffortPart,
): LevelRow {
  return {
    stream,
    effort,
    calls: p.calls,
    outputTokens: p.outputTokens,
    cost: p.cost,
  };
}

/** Rows of the level table: per stream (lead, sub-agents, other) or one per level. */
function effortLevelRows(
  levels: readonly SessionEffortLevel[],
  byStream: boolean,
): LevelRow[] {
  if (!byStream)
    return levels.map((l) => ({
      ...partRow('lead', l.effort, l.total),
      stream: 'all',
    }));
  const lead = levels
    .map((l) => partRow('lead', l.effort, l.lead))
    .filter(hasData);
  const subs = levels
    .map((l) => partRow('subagents', l.effort, l.subagents))
    .filter(hasData);
  const other = levels.map(otherPart).filter(hasData);
  return [...lead, ...subs, ...other];
}

/** Share of the session: cost share when priced, else output-token share. */
function share(
  row: { cost: number | null; outputTokens: number },
  total: SessionEffortResponse['total'],
): string {
  if (row.cost !== null && total.cost !== null && total.cost > 0)
    return `${((row.cost / total.cost) * 100).toFixed(1)}%`;
  if (total.outputTokens > 0)
    return `${((row.outputTokens / total.outputTokens) * 100).toFixed(1)}%`;
  return '—';
}

const th = 'font-medium pb-1 pr-3';
const num = 'py-0.5 pr-3 text-right text-sm font-mono';

function LevelTable({
  data,
  calculatedCost,
}: {
  data: SessionEffortResponse;
  calculatedCost: number | null | undefined;
}) {
  const [byStream, setByStream] = useState(true);
  const rows = effortLevelRows(data.levels, byStream);
  const aboveLevels = new Set(data.aboveDefault?.levels ?? []);
  const matches =
    data.total.cost !== null &&
    calculatedCost != null &&
    Math.abs(data.total.cost - calculatedCost) < COST_EPSILON;
  return (
    <div data-testid="info-effort-levels">
      <div
        className="mb-1 inline-flex rounded border border-border text-xs"
        data-testid="info-effort-view-toggle"
      >
        {(
          [
            [true, 'By stream'],
            [false, 'By level only'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={label}
            type="button"
            aria-pressed={byStream === value}
            onClick={() => setByStream(value)}
            className={cn(
              'px-2 py-0.5',
              byStream === value
                ? 'bg-muted font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            {byStream && <th className={cn(th, 'text-left')}>Stream</th>}
            <th className={cn(th, 'text-left')}>Level</th>
            <th className={cn(th, 'text-right')}>Calls</th>
            <th className={cn(th, 'text-right')}>Output tok</th>
            <th className={cn(th, 'text-right')}>Cost</th>
            <th className={cn(th, 'text-right pr-0')}>Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={`${r.stream}-${r.effort ?? ''}`}
              className="hover:bg-muted/30"
              data-testid="info-effort-level-row"
              data-stream={r.stream}
              data-effort={r.effort ?? ''}
            >
              {byStream && (
                <td className="py-0.5 pr-3 text-xs text-muted-foreground">
                  {STREAM_LABEL[r.stream === 'all' ? 'lead' : r.stream]}
                </td>
              )}
              <td className="py-0.5 pr-3 text-xs">
                <EffortLevelCell
                  effort={r.effort}
                  model={null}
                  above={r.effort !== null && aboveLevels.has(r.effort)}
                />
              </td>
              <td className={num}>{formatInt(r.calls)}</td>
              <td className={num}>{formatInt(r.outputTokens)}</td>
              <td className={num} data-testid="info-effort-level-cost">
                {r.cost !== null ? formatCost(r.cost) : '—'}
              </td>
              <td className={cn(num, 'pr-0')}>{share(r, data.total)}</td>
            </tr>
          ))}
          <tr
            className="border-t-2 border-border font-semibold"
            data-testid="info-effort-total"
            data-matches={matches ? 'true' : 'false'}
          >
            <td className="pt-1 pr-3 text-xs" colSpan={byStream ? 2 : 1}>
              Total
              {matches && (
                <span
                  className="ml-2 font-normal text-emerald-600 dark:text-emerald-400"
                  title="Equals the Calculated total above"
                >
                  = Calculated total ✓
                </span>
              )}
            </td>
            <td className={cn(num, 'pt-1')}>{formatInt(data.total.calls)}</td>
            <td className={cn(num, 'pt-1')}>
              {formatInt(data.total.outputTokens)}
            </td>
            <td
              className={cn(num, 'pt-1')}
              data-testid="info-effort-total-cost"
            >
              {data.total.cost !== null ? formatCost(data.total.cost) : '—'}
            </td>
            <td className={cn(num, 'pt-1 pr-0')}>100%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

interface Props {
  repoId: number;
  teamId?: number;
  session: RepositorySession;
}

export function SessionInfoEffortSection({ repoId, teamId, session }: Props) {
  const query = useSessionEffort(
    repoId,
    session.sessionId,
    teamId,
    session.endTime,
  );
  const data = query.data;
  if (query.isError) return null;
  return (
    <>
      <CollapsibleSection title="By effort level">
        {data ? (
          <LevelTable
            data={data}
            calculatedCost={session.costBreakdown.calculatedCost}
          />
        ) : (
          <Skeleton className="h-16 w-full mb-2" />
        )}
      </CollapsibleSection>
      <CollapsibleSection title="By model × effort">
        {data ? (
          <SessionInfoEffortModels data={data} />
        ) : (
          <Skeleton className="h-16 w-full mb-2" />
        )}
      </CollapsibleSection>
      {data?.aboveDefault && (
        <EffortAboveDefaultHint data={data} aboveDefault={data.aboveDefault} />
      )}
    </>
  );
}
