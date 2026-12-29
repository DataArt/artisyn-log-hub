import type { ProfilingExample } from '../../../../models/profiling';

interface Line {
  text: string;
  value: string;
}

function LineList({ title, lines }: { title: string; lines: Line[] }) {
  if (lines.length === 0) return null;
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted-foreground">
        {title}
      </div>
      <ul className="flex flex-col gap-1">
        {lines.map(({ text, value }, index) => (
          <li key={index} className="flex gap-3 text-xs">
            <span className="w-36 shrink-0 text-right tabular-nums">
              {value}
            </span>
            <code className="whitespace-pre-wrap break-all">{text}</code>
          </li>
        ))}
      </ul>
    </div>
  );
}

function timingLines({ dbMs, poolWaitMs, cpuMs }: ProfilingExample): Line[] {
  const timings: [string, number | undefined][] = [
    ['Database', dbMs],
    ['Waiting for a connection', poolWaitMs],
    ['CPU', cpuMs],
  ];
  return timings.flatMap(([text, ms]) =>
    ms === undefined ? [] : [{ text, value: `${ms} ms` }],
  );
}

/** What one unit of work did: SQL shapes, files or requests with their counts, then the timings. */
export function ProfilingExampleView({
  example,
}: {
  example: ProfilingExample | null;
}) {
  if (!example)
    return (
      <div className="text-xs text-muted-foreground">No example recorded</div>
    );

  const { sql = [], files = [], requests = [], walks } = example;
  return (
    <div className="flex flex-col gap-3">
      <LineList
        title="SQL"
        lines={sql.map(({ shape, count }) => ({
          text: shape,
          value: `${count}×`,
        }))}
      />
      <LineList
        title="Files"
        lines={files.map(({ role, passes }) => ({
          text: role,
          value: `read ${passes}×`,
        }))}
      />
      <LineList
        title="Requests"
        lines={requests.map(({ route, count, repeats }) => ({
          text: route,
          value: `${count}×, ${repeats} identical`,
        }))}
      />
      <LineList
        title="Log walks"
        lines={
          walks === undefined
            ? []
            : [{ text: 'over the same log lines', value: `${walks}×` }]
        }
      />
      <LineList title="Timings" lines={timingLines(example)} />
    </div>
  );
}
