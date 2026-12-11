import { Circle, G, Rect, Svg, Text } from '@react-pdf/renderer';
import type { ExecutiveSummaryModelMixEntry } from '../../../../../../models/repositories';
import {
  effortRingColor,
  MODEL_MIX_COLORS,
  outerRingSlices,
  type ModelEffortMixGroup,
} from '../model-effort-mix';

interface Props {
  modelMix: ExecutiveSummaryModelMixEntry[];
  /** "Split by effort" on: an outer ring of the levels within each model (2026-12-11). */
  effortGroups?: ModelEffortMixGroup[];
}

const R = 40;
const CIRCUMFERENCE = 2 * Math.PI * R;
const R_OUTER = 52;
const CIRCUMFERENCE_OUTER = 2 * Math.PI * R_OUTER;
// pdfkit's dash() rejects a zero-length dash or gap outright ("lengths must be
// numeric and greater than zero") — which a single 100%-share model produces
// exactly (dash = full circumference, gap = 0). Clamp both segments away from
// zero; the visual difference at this radius is imperceptible.
const MIN_SEGMENT = 0.01;

/** Donut segments (length + start angle) of `shares` (fractions of the whole) on a ring. */
function ringSegments(shares: readonly number[], circumference: number) {
  // react-pdf's Svg primitives don't support strokeDashoffset, so each
  // segment is positioned by rotating it into place instead (equivalent
  // effect: -90 places the first segment's start at 12 o'clock).
  let cumulative = 0;
  return shares.map((share) => {
    const rawLength = share * circumference;
    const length = Math.max(
      MIN_SEGMENT,
      Math.min(rawLength, circumference - MIN_SEGMENT),
    );
    const startAngle = (cumulative / circumference) * 360 - 90;
    cumulative += rawLength;
    return { length, startAngle };
  });
}

// Vector counterpart of ModelMixChart.tsx — a donut built from Svg <Circle>
// stroke-dasharray segments (same technique as the wireframe), not a screenshot.
export function ModelMixChartPdf({ modelMix, effortGroups }: Props) {
  const segments = ringSegments(
    modelMix.map((m) => m.share),
    CIRCUMFERENCE,
  );
  // The outer ring follows the sessions basis of the inner ring.
  const outer = effortGroups ? outerRingSlices(effortGroups, 'sessions') : [];
  const outerTotal = outer.reduce((s, o) => s + o.value, 0);
  const outerSegments =
    outerTotal > 0
      ? ringSegments(
          outer.map((o) => o.value / outerTotal),
          CIRCUMFERENCE_OUTER,
        )
      : [];

  return (
    <Svg width={480} height={130}>
      <G transform="translate(65, 65)">
        <Circle
          cx={0}
          cy={0}
          r={R}
          stroke="#f1f5f9"
          strokeWidth={16}
          fill="none"
        />
        {segments.map((seg, i) => (
          <Circle
            key={modelMix[i].model}
            cx={0}
            cy={0}
            r={R}
            stroke={MODEL_MIX_COLORS[i % MODEL_MIX_COLORS.length]}
            strokeWidth={16}
            fill="none"
            strokeDasharray={`${seg.length} ${CIRCUMFERENCE - seg.length}`}
            transform={`rotate(${seg.startAngle})`}
          />
        ))}
        {outerSegments.map((seg, i) => (
          <Circle
            key={outer[i].name}
            cx={0}
            cy={0}
            r={R_OUTER}
            stroke={effortRingColor(outer[i].effort)}
            strokeWidth={6}
            fill="none"
            strokeDasharray={`${seg.length} ${CIRCUMFERENCE_OUTER - seg.length}`}
            transform={`rotate(${seg.startAngle})`}
          />
        ))}
      </G>
      {modelMix.map((m, i) => (
        <G key={`legend-${m.model}`}>
          <Rect
            x={150}
            y={16 + i * 16}
            width={10}
            height={10}
            fill={MODEL_MIX_COLORS[i % MODEL_MIX_COLORS.length]}
          />
          <Text
            x={166}
            y={25 + i * 16}
            style={{ fontSize: 8, fill: '#334155' }}
          >
            {m.model} — {(m.share * 100).toFixed(0)}%
          </Text>
        </G>
      ))}
    </Svg>
  );
}
