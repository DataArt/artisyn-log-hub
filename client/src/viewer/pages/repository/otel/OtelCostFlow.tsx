/**
 * The "Cost flow" card (2026-10-30 otel-tabs-traces, DD-28 / FR-26): the facts route's `flows`
 * rows, laid out by `layoutOtelCostFlow` and drawn by the shared `OtelFlowSankey`.
 *
 * "Split by effort" (2026-12-11 effort-level-per-call): the rows of a `split=effort` response
 * carry `effort`, and the model column becomes one node per (model, level).
 */
import type { ReactNode } from 'react';
import type { OtelFlowRow } from '../../../../models/repositories';
import { EffortSplitToggle } from '../../../components/EffortSplitToggle';
import { EFFORT_SESSION_COUNT_FOOTNOTE } from '../../../lib/effort-split';
import { formatUsd } from './otel-format';
import {
  layoutOtelCostFlow,
  OTEL_FLOW_COLUMN_LABELS,
  type OtelFlowColumn,
} from './otel-cost-flow-layout';
import { OtelFlowSankey } from './OtelFlowSankey';

export interface OtelCostFlowProps {
  flows: readonly OtelFlowRow[];
  columns: readonly OtelFlowColumn[];
  /** Subtitle, e.g. which columns and that the period / filters follow the chart. */
  subtitle?: ReactNode;
  /** The "Split by effort" switch; omitted = no switch. */
  splitEffort?: boolean;
  onSplitEffortChange?: (on: boolean) => void;
}

export function OtelCostFlow({
  flows,
  columns,
  subtitle,
  splitEffort = false,
  onSplitEffortChange,
}: OtelCostFlowProps) {
  const labels = columns.map((c) =>
    c === 'model' && splitEffort
      ? 'Model · effort'
      : OTEL_FLOW_COLUMN_LABELS[c],
  );
  const text =
    subtitle ??
    `${labels.map((l) => l.toLowerCase()).join(' → ')} · same period and filters as the chart`;
  return (
    <OtelFlowSankey
      title="Cost flow"
      subtitle={
        onSplitEffortChange ? (
          <span className="inline-flex flex-wrap items-center gap-3">
            <span>{text}</span>
            <EffortSplitToggle
              checked={splitEffort}
              onChange={onSplitEffortChange}
              testId="otel-flow-split-effort"
            />
          </span>
        ) : (
          text
        )
      }
      footnote={
        splitEffort
          ? `Hover a band or a node for cost, share and calls. Branch = the session's git branch; (unknown) = no git branch recorded. ${EFFORT_SESSION_COUNT_FOOTNOTE}`
          : "Hover a band or a node for cost, share and calls. Branch = the session's git branch; (unknown) = no git branch recorded."
      }
      columnLabels={labels}
      buildLayout={(width, height) =>
        layoutOtelCostFlow(flows, columns, { width, height })
      }
      formatValue={formatUsd}
      isEmpty={flows.length === 0}
      emptyText="No cost in this period."
      testId="otel-cost-flow"
    />
  );
}
