import { Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import type { PatUsageReport } from '../../../../../models/personal-access-tokens';
import { ChartResponsiveContainer } from '../../../../components/ChartResponsiveContainer';

const HOUR_MS = 3_600_000;

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/** One entry per hour of the report, also for the hours without requests, which it leaves out. */
function hourlyRequests({ from, to, buckets }: PatUsageReport) {
  const requests = new Map(
    buckets.map((bucket) => [Date.parse(bucket.hour), bucket.requests]),
  );
  const hours: { hour: number; requests: number }[] = [];
  for (let hour = Date.parse(from); hour < Date.parse(to); hour += HOUR_MS) {
    hours.push({ hour, requests: requests.get(hour) ?? 0 });
  }
  return hours;
}

export function PatUsageChart({ report }: { report: PatUsageReport }) {
  if (report.totals.requests === 0) {
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="admin-pat-usage-empty"
      >
        No requests with access tokens in this period.
      </p>
    );
  }

  const data = hourlyRequests(report);
  const oneDay = data.length <= 24;
  // Over several days the axis names the days, at the first hour of each.
  const dayStarts = data
    .map(({ hour }) => hour)
    .filter((hour) => new Date(hour).getHours() === 0);

  return (
    <div className="h-72 w-full" data-testid="admin-pat-usage-chart">
      <ChartResponsiveContainer>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="4 3" vertical={false} />
          <XAxis
            dataKey="hour"
            ticks={oneDay ? undefined : dayStarts}
            tickFormatter={oneDay ? formatTime : formatDay}
            tick={{ fontSize: 11 }}
            minTickGap={24}
          />
          <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
          <Tooltip
            labelFormatter={(label) =>
              `${formatDay(Number(label))}, ${formatTime(Number(label))}`
            }
          />
          <Bar
            dataKey="requests"
            name="Requests"
            fill="#3b82f6"
            radius={[2, 2, 0, 0]}
            isAnimationActive={false}
          />
        </BarChart>
      </ChartResponsiveContainer>
    </div>
  );
}
