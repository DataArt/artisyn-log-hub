/**
 * Effort-level icon (2026-12-11 effort-level-per-call, FR-2): five bars, low = 1 … max = 5 in
 * the level's colour; an amber dot when the level is above the model's Claude Code default;
 * `⇣` after a sub-agent icon whose parent set the level; a faded variant for a session's
 * non-dominant levels; an unknown level string as outlined bars with "?". The level is never
 * printed next to the icon — level, model default, calls, source and how to change it live in
 * the hover tooltip only. Not reported → no icon (callers render nothing).
 */
import {
  isAboveDefault,
  isKnownEffort,
  modelDefaultEffort,
} from '@loghub/pricing';
import { cn } from '../lib/cn';
import {
  EFFORT_ABOVE_DEFAULT_COLOR,
  EFFORT_EMPTY_BAR_COLOR,
  EFFORT_HOW_TO_CHANGE_TEXT,
  EFFORT_UNKNOWN_COLOR,
  EFFORT_WHY_TEXT,
  effortBarCount,
  effortColor,
} from '../lib/effort-ui';
import { DetailTooltip, type DetailRow } from './DetailTooltip';
import {
  effortLevels,
  type EffortLevelSummary,
} from '../pages/repository/session-log/effort';
import type { EffortMixRow } from '../pages/repository/session-log/types';

const BAR_W = 3;
const BAR_STEP = 4;
/** Bar heights, lowest first (12 px icon). */
const BAR_HEIGHTS = [4, 6, 8, 10, 12];
/** Icon box: 5 bars + room for the dot. */
export const EFFORT_ICON_WIDTH = 22;
export const EFFORT_ICON_HEIGHT = 14;

/**
 * The bars (and dot) as an SVG group in a 22 × 14 box at (`x`, `y`) — used by `EffortIcon` and
 * drawn straight into SVG charts (Agent Tree nodes).
 */
export function EffortBars({
  effort,
  aboveDefault,
  x = 0,
  y = 0,
  scale = 1,
  opacity,
}: {
  effort: string;
  aboveDefault: boolean;
  x?: number;
  y?: number;
  scale?: number;
  opacity?: number;
}) {
  const known = isKnownEffort(effort);
  const filled = effortBarCount(effort);
  const color = effortColor(effort);
  return (
    <g
      transform={`translate(${x}, ${y}) scale(${scale})`}
      opacity={opacity}
      data-effort-bars={effort}
    >
      {BAR_HEIGHTS.map((h, i) =>
        known ? (
          <rect
            key={i}
            x={i * BAR_STEP}
            y={14 - h}
            width={BAR_W}
            height={h}
            fill={i < filled ? color : EFFORT_EMPTY_BAR_COLOR}
          />
        ) : (
          <rect
            key={i}
            x={i * BAR_STEP + 0.4}
            y={14 - h + 0.4}
            width={BAR_W - 0.8}
            height={h - 0.8}
            fill="none"
            stroke={EFFORT_UNKNOWN_COLOR}
            strokeWidth={0.8}
          />
        ),
      )}
      {!known && (
        <text
          x={9.5}
          y={12}
          fontSize={9}
          fontWeight={700}
          textAnchor="middle"
          fill="#374151"
        >
          ?
        </text>
      )}
      {aboveDefault && (
        <circle
          cx={19}
          cy={3}
          r={2.6}
          fill={EFFORT_ABOVE_DEFAULT_COLOR}
          stroke="#ffffff"
          strokeWidth={1}
        />
      )}
    </g>
  );
}

/** Tooltip input of one effort icon. */
export interface EffortTooltipInput {
  effort: string;
  model: string | null;
  /** Calls at this level; `null` = not counted (a sub-agent whose log is not loaded). */
  calls: number | null;
  /** All calls of the scope, for "N of M in <scope>". */
  totalCalls: number | null;
  /** "this turn", "this sub-agent", "this session", … */
  scope: string;
  /** Where the level came from (omitted when not known for the scope). */
  source?: string;
}

/** The tooltip rows of an effort icon (Visual/UX notes): level, default, calls, source, why, how. */
export function effortTooltipRows(t: EffortTooltipInput): DetailRow[] {
  const above = isAboveDefault(t.effort, t.model);
  const def = modelDefaultEffort(t.model);
  const rows: DetailRow[] = [
    {
      label: 'Level',
      value: isKnownEffort(t.effort)
        ? `${t.effort}${above ? ' · above model default' : ''}`
        : `${t.effort} (unknown level)`,
    },
    {
      label: 'Model default',
      value:
        def !== null && t.model !== null
          ? `${def} (${t.model})`
          : 'default unknown',
    },
    {
      label: 'Calls at this level',
      value:
        t.calls === null
          ? 'not counted yet (agent log not loaded)'
          : t.totalCalls !== null
            ? `${t.calls} of ${t.totalCalls} in ${t.scope}`
            : `${t.calls} in ${t.scope}`,
    },
  ];
  if (t.source) rows.push({ label: 'Source', value: t.source });
  rows.push(
    { label: 'Why this level', value: EFFORT_WHY_TEXT },
    { label: 'How to change', value: EFFORT_HOW_TO_CHANGE_TEXT },
  );
  return rows;
}

interface EffortIconProps {
  effort: string;
  /** Model the level ran on — decides the above-default dot. */
  model: string | null;
  faded?: boolean;
  /** `⇣` after the icon: the parent set the level with `Agent(effort)`. */
  setByParent?: boolean;
  /** Tooltip; omitted = no tooltip. */
  tooltip?: EffortTooltipInput;
  className?: string;
}

/** One effort icon (HTML context). */
export function EffortIcon({
  effort,
  model,
  faded = false,
  setByParent = false,
  tooltip,
  className,
}: EffortIconProps) {
  const above = isAboveDefault(effort, model) === true;
  const icon = (
    <span
      data-testid="effort-icon"
      data-effort={effort}
      data-above-default={above ? 'true' : undefined}
      data-faded={faded ? 'true' : undefined}
      data-set-by-parent={setByParent ? 'true' : undefined}
      aria-label="Effort level"
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 align-middle',
        tooltip && 'cursor-help',
        faded && 'opacity-40',
        className,
      )}
    >
      <svg
        width={EFFORT_ICON_WIDTH}
        height={EFFORT_ICON_HEIGHT}
        viewBox={`0 0 ${EFFORT_ICON_WIDTH} ${EFFORT_ICON_HEIGHT}`}
        aria-hidden="true"
      >
        <EffortBars effort={effort} aboveDefault={above} />
      </svg>
      {setByParent && (
        <span className="text-[11px] leading-none text-violet-700">⇣</span>
      )}
    </span>
  );
  return tooltip ? (
    <DetailTooltip rows={effortTooltipRows(tooltip)}>{icon}</DetailTooltip>
  ) : (
    icon
  );
}

interface EffortIconGroupProps {
  mix: readonly EffortMixRow[];
  /** The level shown in full; default = the mix's dominant level (most output tokens). */
  dominant?: string | null;
  scope: string;
  source?: string;
  setByParent?: boolean;
  /** Calls are not known (a predicted sub-agent level). */
  predicted?: boolean;
  testId?: string;
  className?: string;
}

/**
 * The dominant level's icon followed by faded icons for the other levels of `mix`. Not
 * reported levels draw nothing; an empty or all-not-reported mix renders nothing.
 */
export function EffortIconGroup({
  mix,
  dominant,
  scope,
  source,
  setByParent = false,
  predicted = false,
  testId = 'effort-icons',
  className,
}: EffortIconGroupProps) {
  const levels = effortLevels(mix, dominant);
  const shown = levels.filter(
    (l): l is EffortLevelSummary & { effort: string } => l.effort !== null,
  );
  if (shown.length === 0) return null;
  const top = levels[0]?.effort ?? null;
  const totalCalls = levels.reduce((s, l) => s + l.calls, 0);
  return (
    <span
      data-testid={testId}
      className={cn('inline-flex items-center gap-0.5', className)}
    >
      {shown.map((l) => (
        <EffortIcon
          key={l.effort}
          effort={l.effort}
          model={l.model}
          faded={l.effort !== top}
          setByParent={setByParent && l.effort === top}
          tooltip={{
            effort: l.effort,
            model: l.model,
            calls: predicted ? null : l.calls,
            totalCalls: predicted ? null : totalCalls,
            scope,
            ...(source !== undefined && { source }),
          }}
        />
      ))}
    </span>
  );
}
