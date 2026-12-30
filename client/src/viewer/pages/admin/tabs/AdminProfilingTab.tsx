import { Fragment, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-react';
import type { ProfilingFinding } from '../../../../models/profiling';
import { PageState } from '../../../components/PageState';
import { useProfilingState } from '../../../hooks/useProfilingState';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from '../../../ui/table';
import { formatTimestamp } from './AdminErrorLogsTab';
import { ProfilingExampleView } from './ProfilingExampleView';

const COLUMN_COUNT = 6;

function FindingRows({ finding }: { finding: ProfilingFinding }) {
  const [expanded, setExpanded] = useState(false);
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <Fragment>
      <TableRow
        data-testid="profiling-finding"
        className="cursor-pointer hover:bg-muted/30"
        onClick={() => setExpanded((value) => !value)}
      >
        <TableCell className="align-top">
          {/* No handler of its own: its click, keyboard included, bubbles to the row. */}
          <button
            type="button"
            aria-expanded={expanded}
            className="inline-flex items-center gap-1"
          >
            <Chevron className="size-3.5 text-muted-foreground" />
            {finding.rule}
          </button>
        </TableCell>
        <TableCell className="whitespace-normal break-all align-top font-mono text-xs">
          {finding.unit}
        </TableCell>
        <TableCell className="whitespace-normal break-all align-top font-mono text-xs">
          {finding.detail}
        </TableCell>
        <TableCell className="align-top font-mono text-xs">
          {formatTimestamp(finding.firstSeen)}
        </TableCell>
        <TableCell className="align-top font-mono text-xs">
          {formatTimestamp(finding.lastSeen)}
        </TableCell>
        <TableCell className="text-right align-top tabular-nums">
          {finding.count.toLocaleString('en-US')}
        </TableCell>
      </TableRow>
      {expanded && (
        <TableRow
          data-testid="profiling-example"
          className="bg-muted/20 hover:bg-muted/20"
        >
          <TableCell
            colSpan={COLUMN_COUNT}
            className="whitespace-normal px-8 py-3"
          >
            <ProfilingExampleView example={finding.example} />
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

/** Rendered by `AdminPage` only while the server runs in the profiling mode. */
export function AdminProfilingTab() {
  const { data } = useProfilingState(true);
  const [oldestFirst, setOldestFirst] = useState(false);

  if (!data) return <PageState message="Loading…" />;
  if (data.findings.length === 0)
    return <PageState message="No findings yet" />;

  // The server sends the last seen first.
  const findings = oldestFirst ? [...data.findings].reverse() : data.findings;
  const SortArrow = oldestFirst ? ArrowUp : ArrowDown;

  return (
    <div className="p-4">
      <div className="rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Rule</TableHead>
              <TableHead>Unit</TableHead>
              <TableHead>Detail</TableHead>
              <TableHead>First seen</TableHead>
              <TableHead aria-sort={oldestFirst ? 'ascending' : 'descending'}>
                <button
                  type="button"
                  className="inline-flex items-center gap-1"
                  onClick={() => setOldestFirst((value) => !value)}
                >
                  Last seen
                  <SortArrow className="size-3" />
                </button>
              </TableHead>
              <TableHead className="text-right">Count</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {findings.map((finding) => (
              <FindingRows key={finding.fingerprint} finding={finding} />
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
