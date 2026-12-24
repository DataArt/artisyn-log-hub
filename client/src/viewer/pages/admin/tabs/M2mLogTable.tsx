import { type ReactNode, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type {
  M2mActionInfo,
  M2mLogItem,
  M2mRefusedReason,
} from '../../../../models/m2m';
import { fetchM2mLog } from '../../../api';
import { DateTime } from '../../../components/DateTime';
import { cn } from '../../../lib/cn';
import { Button } from '../../../ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip';
import { M2M_LOG_KEY } from './m2m-log-query';

const REASON_LABELS: Record<M2mRefusedReason, string> = {
  wrong_token: 'Wrong token',
  missing_token: 'Missing token',
  throttled: 'Too many failed tokens',
  m2m_disabled: 'M2M disabled',
};

const RESULT_CLASSES = {
  ok: 'bg-emerald-50 text-emerald-700',
  failed: 'bg-red-50 text-red-700',
  refused: 'bg-amber-50 text-amber-700',
};

function Dash() {
  return <span className="text-muted-foreground">—</span>;
}

function actionText(
  item: M2mLogItem,
  labels: ReadonlyMap<string, string>,
): string | null {
  switch (item.kind) {
    case 'switch':
      return item.target === 'on' ? 'Switch M2M on' : 'Switch M2M off';
    case 'refused':
      // While M2M is off a call is refused after its token was accepted.
      return item.reason === 'm2m_disabled' ? null : 'Token check';
    case 'call':
      return item.action && (labels.get(item.action) ?? item.action);
  }
}

function targetText(item: M2mLogItem): string | null {
  if (item.kind !== 'switch') return item.target;
  return item.actorEmail && `by ${item.actorEmail}`;
}

function ResultBadge({
  tone,
  hint,
  children,
}: {
  tone: keyof typeof RESULT_CLASSES;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const className = cn(
    'inline-block rounded px-1.5 py-0.5 text-xs font-medium',
    RESULT_CLASSES[tone],
  );
  if (hint === undefined) return <span className={className}>{children}</span>;
  return (
    <Tooltip>
      <TooltipTrigger className={className}>{children}</TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

function Result({ item }: { item: M2mLogItem }) {
  if (item.kind === 'refused') {
    return (
      <ResultBadge
        tone="refused"
        hint={
          item.count > 1 ? (
            <>
              Last call <DateTime value={item.lastAt} />
            </>
          ) : undefined
        }
      >
        {item.reason && REASON_LABELS[item.reason]} · {item.count}{' '}
        {item.count === 1 ? 'call' : 'calls'}
      </ResultBadge>
    );
  }
  if (item.errorCode !== null) {
    return (
      <ResultBadge tone="failed" hint={item.errorCode}>
        Failed · {item.status}
      </ResultBadge>
    );
  }
  return <ResultBadge tone="ok">OK</ResultBadge>;
}

/** The M2M log, one page at a time, newest first. */
export function M2mLogTable({ actions }: { actions: M2mActionInfo[] }) {
  // `before` of every page opened after the newest one; the last entry is the page on screen.
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);

  const { data, isError, isPlaceholderData } = useQuery({
    queryKey: [...M2M_LOG_KEY, before ?? null],
    queryFn: () => fetchM2mLog(before),
    placeholderData: keepPreviousData,
  });

  const labels = new Map(actions.map((a) => [a.id, a.label]));
  const nextBefore = data?.nextBefore ?? null;

  return (
    <section data-testid="m2m-log">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Log</h2>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {cursors.length === 0 ? (
            <span>Newest first</span>
          ) : (
            <Button
              variant="link"
              size="xs"
              className="px-0"
              onClick={() => setCursors(cursors.slice(0, -1))}
              data-testid="m2m-log-newer"
            >
              ‹ Newer
            </Button>
          )}
          {nextBefore !== null && (
            <>
              <span>·</span>
              <Button
                variant="link"
                size="xs"
                className="px-0"
                disabled={isPlaceholderData}
                onClick={() => setCursors([...cursors, nextBefore])}
                data-testid="m2m-log-older"
              >
                Older ›
              </Button>
            </>
          )}
        </div>
      </div>
      {isError ? (
        <p className="py-4 text-sm text-destructive">Could not load the log</p>
      ) : data === undefined ? (
        <p className="py-4 text-sm text-muted-foreground">Loading…</p>
      ) : data.items.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          No records yet. Changes, failed and refused calls and uses of the
          switch appear here.
        </p>
      ) : (
        <Table className={cn('text-[13px]', isPlaceholderData && 'opacity-60')}>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>IP</TableHead>
              <TableHead>Token id</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Result</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((item) => (
              <TableRow
                key={item.id}
                className="border-border"
                data-testid="m2m-log-row"
                data-kind={item.kind}
              >
                <TableCell>
                  <DateTime value={item.at} />
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {item.kind === 'refused' && item.ip === 'other'
                    ? 'other addresses'
                    : item.ip}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {item.tokenId ?? <Dash />}
                </TableCell>
                <TableCell>{actionText(item, labels) ?? <Dash />}</TableCell>
                <TableCell className="min-w-48 whitespace-normal wrap-anywhere">
                  {targetText(item) ?? <Dash />}
                </TableCell>
                <TableCell>
                  <Result item={item} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
