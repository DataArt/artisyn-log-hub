import { useState } from 'react';
import type { UploadQueueEntry, UploadQueueStatus } from '../../../../models';
import { formatBytes } from '../../../lib/format';
import { cn } from '../../../lib/cn';
import { Button } from '../../../ui/button';
import { TableRow, TableCell } from '../../../ui/table';
import { UploadQueueEntryDetailModal } from './UploadQueueEntryDetailModal';

const STATUS_DOT_CLASSES: Record<UploadQueueStatus, string> = {
  pending: 'bg-gray-400',
  processing: 'bg-blue-600',
  partially_uploaded: 'bg-amber-600',
  failed: 'bg-red-600',
  rejected_foreign_session: 'bg-muted-foreground',
};

const STATUS_TEXT_CLASSES: Record<UploadQueueStatus, string> = {
  pending: 'text-foreground',
  processing: 'text-blue-700 dark:text-blue-400',
  partially_uploaded: 'text-amber-700 dark:text-amber-400 font-semibold',
  failed: 'text-red-600 dark:text-red-400 font-semibold',
  rejected_foreign_session: 'text-muted-foreground',
};

const STATUS_LABEL: Record<UploadQueueStatus, string> = {
  pending: 'pending',
  processing: 'processing…',
  partially_uploaded: 'partially uploaded',
  failed: 'failed',
  rejected_foreign_session: 'Rejected: foreign session',
};

function formatReceivedAt(value: string): string {
  const date = new Date(value);
  if (isNaN(date.getTime())) return value;
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${y}-${mo}-${d} ${h}:${mi}:${s}`;
}

/**
 * The server's text for a failure that is not the file's fault, e.g. "Session `<id>`: transcript of
 * 350 MB could not be processed (worker stopped 5 times). The file is kept, an admin can retry it."
 */
const NOT_PROCESSED_TEXT =
  /^Session `[^`]*`: (transcript of \S+ MB could not be processed) \((.*)\)\.( The file is kept, .*)?$/s;

/**
 * Error lines under the file name. The list already names the session, so a server-side failure is
 * shown without it; any other text, an older server's included, is shown as it came.
 */
function errorLines(message: string): string[] {
  const match = NOT_PROCESSED_TEXT.exec(message);
  if (!match) return [message];
  const [, what, reason, kept] = match;
  const lines = [`${what[0].toUpperCase()}${what.slice(1)}: ${reason}.`];
  if (kept) {
    // A stopped worker or thread is a limit of this version; other causes are the server's setup.
    lines.push(
      / stopped \d+ times$/.test(reason)
        ? 'The file is kept. Retry it after an upgrade.'
        : 'The file is kept. Retry it when the cause is fixed.',
    );
  }
  return lines;
}

function StatusCell({ status }: { status: UploadQueueStatus }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={cn(
          'inline-block size-2 rounded-full',
          STATUS_DOT_CLASSES[status],
        )}
      />
      <span className={STATUS_TEXT_CLASSES[status]}>
        {STATUS_LABEL[status]}
      </span>
    </span>
  );
}

export function UploadQueueEntryRow({ row }: { row: UploadQueueEntry }) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  return (
    <TableRow
      className={
        row.status === 'failed'
          ? 'bg-red-50 dark:bg-red-950/20 border-l-2 border-red-600'
          : row.status === 'partially_uploaded'
            ? 'bg-amber-50 dark:bg-amber-950/20 border-l-2 border-amber-600'
            : ''
      }
    >
      <TableCell className="whitespace-normal">
        {row.fileName}
        {row.status === 'failed' && row.errorMessage && (
          <div className="mt-0.5 text-[11px] text-red-600 dark:text-red-400">
            {errorLines(row.errorMessage).map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        )}
        {row.status === 'partially_uploaded' &&
          row.chunksReceived != null &&
          row.totalChunks != null && (
            <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
              {/* No byte count: the server does not keep the received bytes, and
                  a chunk's size is not fixed (the hook sizes gzipped slices by
                  their wire size), so any estimate from the chunk count is wrong. */}
              Chunk {row.chunksReceived} of {row.totalChunks} received
            </div>
          )}
      </TableCell>
      <TableCell>{row.logType}</TableCell>
      <TableCell className="whitespace-nowrap">
        {formatReceivedAt(row.receivedAt)}
      </TableCell>
      <TableCell>{formatBytes(row.sizeBytes)}</TableCell>
      <TableCell>
        <StatusCell status={row.status} />
      </TableCell>
      <TableCell className="text-right">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setDetailsOpen(true)}
        >
          Details
        </Button>
        {detailsOpen && (
          <UploadQueueEntryDetailModal
            entry={row}
            onClose={() => setDetailsOpen(false)}
          />
        )}
      </TableCell>
    </TableRow>
  );
}
