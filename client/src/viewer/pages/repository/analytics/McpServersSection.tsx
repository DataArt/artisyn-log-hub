/** Calls per MCP server, summed over the sessions and their sub-agents. */
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/ui/table';
import { formatCount, formatCountOrDash } from '@/lib/usage-analytics-format';
import type {
  ActivityBuckets,
  McpServerRow,
} from '../../../../models/repositories';
import { ActivityCell, ActivityHead } from './UsageRankingParts';

export function McpServersSection({
  servers,
  buckets,
}: {
  servers: McpServerRow[];
  buckets: ActivityBuckets | undefined;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">MCP servers</h3>
      {servers.length === 0 ? (
        <div className="flex items-center justify-center h-24 text-sm text-muted-foreground border border-dashed rounded-md">
          No MCP tool activity in the selected range.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Server</TableHead>
                <TableHead className="text-right">Calls</TableHead>
                <TableHead className="text-right">Failures</TableHead>
                <TableHead className="text-right">Unresolved</TableHead>
                {buckets && <ActivityHead unit="calls" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.map((server) => (
                <TableRow key={server.server}>
                  <TableCell className="font-mono text-xs">
                    {server.server}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatCount(server.calls)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatCountOrDash(server.failures)}
                  </TableCell>
                  <TableCell className="text-right font-mono">
                    {formatCountOrDash(server.unresolved)}
                  </TableCell>
                  {buckets && (
                    <ActivityCell
                      values={server.activity}
                      buckets={buckets}
                      unit="calls"
                    />
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
