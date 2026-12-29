/** Header and Activity cells shared by the three Usage Ranking tables. */
import type { ReactNode } from 'react';
import { TableCell, TableHead } from '@/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/tooltip';
import { NO_VALUE } from '@/lib/usage-analytics-format';
import type { ActivityBuckets } from '../../../../models/repositories';
import { MicroBarChart } from './MicroBarChart';

/** A header cell that explains its column on hover. */
export function HintHead({
  label,
  tip,
  align = 'right',
}: {
  label: string;
  tip: ReactNode;
  align?: 'left' | 'right';
}) {
  return (
    <TableHead className={align === 'right' ? 'text-right' : undefined}>
      <Tooltip>
        <TooltipTrigger className="underline decoration-dotted">
          {label}
        </TooltipTrigger>
        <TooltipContent className="max-w-[320px]">{tip}</TooltipContent>
      </Tooltip>
    </TableHead>
  );
}

/** Tables leave the Activity column out when the server sent no time axis (older versions). */
export function ActivityHead({ unit }: { unit: string }) {
  return (
    <HintHead
      label="Activity"
      align="left"
      tip={`When the ${unit} happened over the selected range. Each chart is scaled to its own row's peak. A session and its sub-agents count at the time the session started.`}
    />
  );
}

export function ActivityCell({
  values,
  buckets,
  unit,
}: {
  values: readonly number[] | undefined;
  buckets: ActivityBuckets;
  unit: string;
}) {
  return (
    <TableCell className="py-1">
      {values ? (
        <MicroBarChart values={values} buckets={buckets} unit={unit} />
      ) : (
        NO_VALUE
      )}
    </TableCell>
  );
}
