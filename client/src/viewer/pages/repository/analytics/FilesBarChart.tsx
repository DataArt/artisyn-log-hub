import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import type { TimelineSession } from '../../../../models/repositories';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/ui/dialog';
import {
  type FilesMetricKey,
  type FilesMetricDef,
  buildFilesMetrics,
  diffLines,
} from './metrics';
import { DEFAULT_METRIC } from './view-metrics';
import { ViewportPopover } from '../../../components/ViewportPopover';
import { PROMPT_HIDDEN_LABEL } from '../../../lib/access-mode-copy';
import {
  analyticsGroupColorScale,
  analyticsGroupKeys,
  type AnalyticsGroupBy,
} from './analytics-group-scale';

type MetricDef = FilesMetricDef;

interface Props {
  sessions: TimelineSession[];
  startDate: string;
  endDate: string;
  groupBy: AnalyticsGroupBy;
  activeMetric: FilesMetricKey;
  onSessionClick?: (sessionId: string) => void;
}

interface TooltipState {
  x: number;
  y: number;
  hourLabel: string;
  sessions: TimelineSession[];
  metric: MetricDef;
}

interface ModalState {
  hourLabel: string;
  sessions: TimelineSession[];
  metric: MetricDef;
}

const TOP_MARGIN = 16;
const BOTTOM_MARGIN = 48;
const LEFT_MARGIN = 64;
const RIGHT_MARGIN = 16;
const CHART_HEIGHT = 300;
const SEGMENT_GAP = 1;
const TOOLTIP_MAX = 3;

function resolveMetricValue(
  session: TimelineSession,
  key: FilesMetricKey,
): number {
  if (key === 'filesEditedWritten') return session.filesEditedWritten ?? 0;
  if (key === 'linesChanged') return diffLines(session);
  const catMatch = /^cat:(.+):(files|bytes)$/.exec(key);
  if (catMatch) {
    const [, cat, field] = catMatch;
    return (
      session.fileStatsByCategory?.[cat]?.[field as 'files' | 'bytes'] ?? 0
    );
  }
  return 0;
}

function zoneColor(value: number, maxY: number): string {
  if (maxY === 0) return '#3b82f6';
  const low = maxY * 0.25;
  const mid = maxY * 0.75;
  if (value <= low) return '#22c55e';
  if (value <= mid) return '#3b82f6';
  return '#f97316';
}

function SessionRow({
  session,
  metric,
  className,
  onSessionClick,
}: {
  session: TimelineSession;
  metric: MetricDef;
  className?: string;
  onSessionClick?: (sessionId: string) => void;
}) {
  const start = new Date(session.startTime);
  const end = new Date(session.endTime);
  const startStr = start.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const endStr = end.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  const prompt = session.firstPrompt ?? PROMPT_HIDDEN_LABEL;
  const preview = prompt.length > 50 ? prompt.slice(0, 50) + '…' : prompt;
  const value = resolveMetricValue(session, metric.key);

  return (
    <div
      className={`${className ?? ''} ${onSessionClick ? 'cursor-pointer rounded hover:bg-accent/50 transition-colors' : ''}`}
      onClick={
        onSessionClick ? () => onSessionClick(session.sessionId) : undefined
      }
    >
      <div className="text-xs text-muted-foreground">
        {startStr}–{endStr}
      </div>
      {preview && (
        <div className="text-xs font-medium break-words mt-0.5">{preview}</div>
      )}
      <div className="flex flex-wrap gap-x-3 text-xs mt-0.5 font-mono">
        {value > 0 && (
          <span className="font-semibold">
            {metric.format(value)} {metric.yLabel}
          </span>
        )}
        {session.gitBranch && (
          <span className="text-muted-foreground">{session.gitBranch}</span>
        )}
      </div>
    </div>
  );
}

function HourTooltip({ x, y, hourLabel, sessions, metric }: TooltipState) {
  const shown = sessions.slice(0, TOOLTIP_MAX);
  const extra = sessions.length - TOOLTIP_MAX;

  return (
    <ViewportPopover x={x} y={y} offset={12} maxWidth={320}>
      <div className="text-xs font-semibold text-muted-foreground mb-2">
        {hourLabel}
      </div>
      {shown.map((session, i) => (
        <SessionRow
          key={session.sessionId}
          session={session}
          metric={metric}
          className={i > 0 ? 'border-t border-border pt-1.5 mt-1.5' : undefined}
        />
      ))}
      {extra > 0 && (
        <div className="text-xs text-muted-foreground mt-1.5 pt-1.5 border-t border-border">
          +{extra} more · click to see all
        </div>
      )}
    </ViewportPopover>
  );
}

function HourModal({
  state,
  onClose,
  onSessionClick,
}: {
  state: ModalState;
  onClose: () => void;
  onSessionClick?: (sessionId: string) => void;
}) {
  function handleSessionClick(sessionId: string) {
    onClose();
    onSessionClick?.(sessionId);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{state.hourLabel}</DialogTitle>
        </DialogHeader>
        <div className="overflow-y-auto max-h-[60vh]">
          {state.sessions.map((session, i) => (
            <SessionRow
              key={session.sessionId}
              session={session}
              metric={state.metric}
              className={i > 0 ? 'border-t border-border pt-2 mt-2' : undefined}
              onSessionClick={onSessionClick ? handleSessionClick : undefined}
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ZoneLegend() {
  return (
    <div className="flex items-center gap-4 mt-2 px-1 text-xs text-muted-foreground">
      {(
        [
          { color: '#22c55e', label: '<25%' },
          { color: '#3b82f6', label: '25–75%' },
          { color: '#f97316', label: '>75%' },
        ] as const
      ).map(({ color, label }) => (
        <span key={label} className="flex items-center gap-1">
          <span
            className="inline-block w-3 h-3 rounded-sm opacity-85"
            style={{ backgroundColor: color }}
          />
          {label}
        </span>
      ))}
    </div>
  );
}

function GroupLegend({
  keys,
  colorScale,
}: {
  keys: string[];
  colorScale: d3.ScaleOrdinal<string, string>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4 mt-2 px-1 text-xs text-muted-foreground">
      {keys.map((key) => (
        <span key={key} className="flex items-center gap-1">
          <span
            className="inline-block w-3 h-3 rounded-sm opacity-85"
            style={{ backgroundColor: colorScale(key) }}
          />
          {key}
        </span>
      ))}
    </div>
  );
}

export function FilesBarChart({
  sessions,
  startDate: _startDate,
  endDate: _endDate,
  groupBy,
  activeMetric,
  onSessionClick,
}: Props) {
  const xAxisRef = useRef<SVGGElement>(null);
  const yAxisRef = useRef<SVGGElement>(null);
  const gridRef = useRef<SVGGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);

  const categories = useMemo(() => {
    const catSet = new Set<string>();
    for (const s of sessions) {
      for (const cat of Object.keys(s.fileStatsByCategory ?? {})) {
        catSet.add(cat);
      }
    }
    return Array.from(catSet).sort();
  }, [sessions]);

  const filesMetrics = useMemo(
    () => buildFilesMetrics(categories),
    [categories],
  );

  const metric =
    filesMetrics.find((m) => m.key === activeMetric) ??
    filesMetrics.find((m) => m.key === DEFAULT_METRIC.files) ??
    filesMetrics[0];

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidth(w);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Group sessions by truncated hour (only sessions with nonzero metric value)
  const hourGroups = new Map<string, TimelineSession[]>();
  for (const s of sessions) {
    const value = resolveMetricValue(s, metric.key);
    if (value <= 0) continue;
    const d = new Date(s.startTime);
    d.setMinutes(0, 0, 0);
    const key = d.toISOString();
    if (!hourGroups.has(key)) hourGroups.set(key, []);
    hourGroups.get(key)!.push(s);
  }
  const allHours = Array.from(hourGroups.keys()).sort();

  // Max total per hour (for Y scale)
  let maxY = 1;
  for (const sArr of hourGroups.values()) {
    const total = sArr.reduce(
      (t, s) => t + resolveMetricValue(s, metric.key),
      0,
    );
    if (total > maxY) maxY = total;
  }

  // Max single-session value across the period (for zone color thresholds)
  let maxSessionValue = 1;
  for (const s of sessions) {
    const v = resolveMetricValue(s, metric.key);
    if (v > maxSessionValue) maxSessionValue = v;
  }

  const xScale = d3
    .scaleBand(allHours, [LEFT_MARGIN, width - RIGHT_MARGIN])
    .padding(0.2);

  const yScale = d3
    .scaleLinear()
    .domain([0, maxY])
    .range([CHART_HEIGHT - BOTTOM_MARGIN, TOP_MARGIN]);

  const groupKeys = analyticsGroupKeys(sessions, groupBy);
  const colorScale = analyticsGroupColorScale(groupKeys, groupBy);

  const maxLabels = 24;
  const culledHours: string[] =
    allHours.length <= maxLabels
      ? allHours
      : allHours.filter(
          (_, i) => i % Math.ceil(allHours.length / maxLabels) === 0,
        );

  useEffect(() => {
    if (!xAxisRef.current) return;
    d3.select(xAxisRef.current)
      .call(
        d3
          .axisBottom(xScale)
          .tickValues(culledHours)
          .tickFormat((d) => {
            const date = new Date(String(d));
            const h = date.getHours();
            if (h === 0) {
              return date.toLocaleDateString([], {
                month: 'short',
                day: 'numeric',
              });
            }
            return `${h}:${String(date.getMinutes()).padStart(2, '0')}`;
          })
          .tickSize(4),
      )
      .select('.domain')
      .attr('stroke', 'currentColor')
      .attr('opacity', 0.3);
    d3.select(xAxisRef.current)
      .selectAll('.tick line')
      .attr('stroke', 'currentColor')
      .attr('opacity', 0.3);
    d3.select(xAxisRef.current)
      .selectAll('.tick text')
      .attr('fill', 'currentColor')
      .attr('font-size', '10px')
      .attr('transform', 'rotate(-45)')
      .attr('text-anchor', 'end');
  });

  useEffect(() => {
    if (!yAxisRef.current) return;
    d3.select(yAxisRef.current)
      .call(
        d3
          .axisLeft(yScale)
          .ticks(5)
          .tickFormat((d) => {
            const v = d as number;
            if (metric.yLabel === 'bytes') {
              if (v >= 1_048_576) return `${(v / 1_048_576).toFixed(1)}M`;
              if (v >= 1_024) return `${(v / 1_024).toFixed(1)}K`;
              return `${v}`;
            }
            if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
            if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`;
            return `${v}`;
          })
          .tickSize(4),
      )
      .select('.domain')
      .attr('stroke', 'currentColor')
      .attr('opacity', 0.3);
    d3.select(yAxisRef.current)
      .selectAll('.tick line')
      .attr('stroke', 'currentColor')
      .attr('opacity', 0.3);
    d3.select(yAxisRef.current)
      .selectAll('.tick text')
      .attr('fill', 'currentColor')
      .attr('font-size', '10px');

    if (!gridRef.current) return;
    const gridWidth = width - LEFT_MARGIN - RIGHT_MARGIN;
    const gridSel = d3.select(gridRef.current);
    gridSel.call(
      d3
        .axisLeft(yScale)
        .ticks(5)
        .tickSize(-gridWidth)
        .tickFormat(() => ''),
    );
    gridSel.select('.domain').remove();
    gridSel
      .selectAll('.tick line')
      .attr('stroke', 'currentColor')
      .attr('opacity', 0.12);
    gridSel.selectAll('.tick text').remove();
  });

  return (
    <div ref={containerRef} className="relative w-full">
      <svg
        width={width}
        height={CHART_HEIGHT}
        style={{ display: 'block', overflow: 'visible' }}
      >
        <g ref={gridRef} transform={`translate(${LEFT_MARGIN}, 0)`} />
        {allHours.map((hourKey) => {
          const hourSessions = (hourGroups.get(hourKey) ?? []).sort(
            (a, b) =>
              resolveMetricValue(b, metric.key) -
              resolveMetricValue(a, metric.key),
          );
          const barX = xScale(hourKey) ?? 0;
          const barW = xScale.bandwidth();

          const segments: {
            key: string;
            segY: number;
            segH: number;
            fill: string;
          }[] = [];
          let currentY = yScale(0);

          if (groupBy !== 'none') {
            const groupTotals = new Map<string, number>();
            for (const s of hourSessions) {
              const g = s.group ?? 'unknown';
              groupTotals.set(
                g,
                (groupTotals.get(g) ?? 0) + resolveMetricValue(s, metric.key),
              );
            }
            const sorted = Array.from(groupTotals.entries()).sort(
              (a, b) => b[1] - a[1],
            );
            for (const [g, total] of sorted) {
              const segH = Math.max(1, yScale(0) - yScale(total));
              const segY = currentY - segH;
              currentY = segY - SEGMENT_GAP;
              segments.push({ key: g, segY, segH, fill: colorScale(g) });
            }
          } else {
            for (const session of hourSessions) {
              const value = resolveMetricValue(session, metric.key);
              const segH = Math.max(1, yScale(0) - yScale(value));
              const segY = currentY - segH;
              currentY = segY - SEGMENT_GAP;
              segments.push({
                key: session.sessionId,
                segY,
                segH,
                fill: zoneColor(value, maxSessionValue),
              });
            }
          }

          const hourDate = new Date(hourKey);
          const hourLabel = hourDate.toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });

          return (
            <g
              key={hourKey}
              style={{ cursor: 'pointer' }}
              onMouseMove={(e) =>
                setTooltip({
                  x: e.clientX,
                  y: e.clientY,
                  hourLabel,
                  sessions: hourSessions,
                  metric,
                })
              }
              onMouseLeave={() => setTooltip(null)}
              onClick={() => {
                setTooltip(null);
                setModal({ hourLabel, sessions: hourSessions, metric });
              }}
            >
              {segments.map(({ key, segY, segH, fill }) => (
                <rect
                  key={key}
                  x={barX}
                  y={segY}
                  width={barW}
                  height={segH}
                  fill={fill}
                  opacity={0.85}
                  rx={2}
                />
              ))}
            </g>
          );
        })}

        <g
          ref={xAxisRef}
          transform={`translate(0, ${CHART_HEIGHT - BOTTOM_MARGIN})`}
        />
        <g ref={yAxisRef} transform={`translate(${LEFT_MARGIN}, 0)`} />
        <text
          x={LEFT_MARGIN - 8}
          y={TOP_MARGIN - 4}
          textAnchor="middle"
          fontSize={9}
          fill="currentColor"
          opacity={0.5}
        >
          {metric.yLabel}
        </text>
      </svg>

      {groupBy === 'none' ? (
        <ZoneLegend />
      ) : (
        <GroupLegend keys={groupKeys} colorScale={colorScale} />
      )}

      {tooltip && <HourTooltip {...tooltip} />}
      {modal && (
        <HourModal
          state={modal}
          onClose={() => setModal(null)}
          onSessionClick={onSessionClick}
        />
      )}
    </div>
  );
}
