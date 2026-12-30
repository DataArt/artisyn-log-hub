/**
 * The Activity chart of one Usage Ranking row: one bar per time bucket, scaled to the row's own
 * peak, so it shows when the row was busy and not how it compares with other rows. Empty buckets
 * draw nothing. Hovering a bucket's column shows its time range and value.
 */
import { useState, type MouseEvent } from 'react';
import { HoverPopover } from '../../../components/ViewportPopover';
import { formatLocalTimestamp, localDayKey } from '@/lib/format';
import { formatCount } from '@/lib/usage-analytics-format';
import type { ActivityBuckets } from '../../../../models/repositories';

const WIDTH = 200;
const HEIGHT = 22;
/** The bars stand on a 1 px baseline rule. */
const PLOT_H = HEIGHT - 1;
/** A bucket with any activity shows at least this tall, so a quiet one is not lost. */
const MIN_BAR = 2;
/** From this column width on there is room for a 1 px gap between bars. */
const GAP_FROM_WIDTH = 3;

interface MicroBar {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Bars of the non-zero buckets, on whole pixels. */
function microBars(values: readonly number[], count: number): MicroBar[] {
  const max = Math.max(0, ...values);
  if (max <= 0) return [];
  return values.flatMap((value, index) => {
    if (value <= 0) return [];
    const x = Math.round((index * WIDTH) / count);
    const column = Math.round(((index + 1) * WIDTH) / count) - x;
    const width = column >= GAP_FROM_WIDTH ? column - 1 : column;
    const height = Math.max(MIN_BAR, Math.round((value / max) * PLOT_H));
    return [{ index, x, y: PLOT_H - height, width, height }];
  });
}

/** `2026-12-20 08:00 – 12:00` in local time; the end names its day only when it differs. */
function bucketRange(buckets: ActivityBuckets, index: number): string {
  const startMs = Date.parse(buckets.start) + index * buckets.bucketMs;
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(startMs + buckets.bucketMs).toISOString();
  const start = formatLocalTimestamp(startIso).slice(0, 16);
  const end = formatLocalTimestamp(endIso).slice(0, 16);
  const sameDay = localDayKey(startIso) === localDayKey(endIso);
  return `${start} – ${sameDay ? end.slice(11) : end}`;
}

export function MicroBarChart({
  values,
  buckets,
  unit,
}: {
  /** One value per bucket, in order of time. */
  values: readonly number[];
  buckets: ActivityBuckets;
  /** What is counted, in the plural: `calls`, `reads`. */
  unit: string;
}) {
  const [hovered, setHovered] = useState(0);

  const trackBucket = (e: MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const index = Math.floor(
      ((e.clientX - box.left) / box.width) * buckets.count,
    );
    setHovered(Math.min(buckets.count - 1, Math.max(0, index)));
  };

  return (
    <HoverPopover
      className="px-3 py-1.5 text-xs"
      content={
        <>
          <div className="text-muted-foreground">
            {bucketRange(buckets, hovered)}
          </div>
          <div className="font-mono">
            {formatCount(values[hovered] ?? 0)} {unit}
          </div>
        </>
      }
    >
      <div
        className="w-fit"
        onMouseMove={trackBucket}
        data-testid="micro-bar-chart"
      >
        <svg
          width={WIDTH}
          height={HEIGHT}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="block"
          shapeRendering="crispEdges"
          role="img"
          aria-label={`Activity over time, peak ${formatCount(Math.max(0, ...values))} ${unit}`}
        >
          <rect
            x={0}
            y={PLOT_H}
            width={WIDTH}
            height={1}
            className="fill-border"
          />
          <g className="fill-indigo-500" data-testid="micro-bar-chart-bars">
            {microBars(values, buckets.count).map((bar) => (
              <rect
                key={bar.index}
                x={bar.x}
                y={bar.y}
                width={bar.width}
                height={bar.height}
              />
            ))}
          </g>
        </svg>
      </div>
    </HoverPopover>
  );
}
