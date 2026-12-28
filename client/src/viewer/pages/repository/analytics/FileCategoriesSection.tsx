/** What the sessions and their sub-agents read, per file category, in the server's ranking. */
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/ui/table';
import { formatTokens } from '@/lib/format';
import { formatCount } from '@/lib/usage-analytics-format';
import type {
  ActivityBuckets,
  FileCategoryRow,
} from '../../../../models/repositories';
import { ActivityCell, ActivityHead, HintHead } from './UsageRankingParts';

export function FileCategoriesSection({
  categories,
  buckets,
}: {
  categories: FileCategoryRow[];
  buckets: ActivityBuckets | undefined;
}) {
  return (
    <section
      className="flex flex-col gap-2"
      data-testid="usage-ranking-file-categories"
    >
      <h3 className="text-sm font-semibold">File categories</h3>
      {categories.length === 0 ? (
        <div className="flex items-center justify-center h-24 text-sm text-muted-foreground border border-dashed rounded-md">
          No file reads in the selected range.
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Category</TableHead>
              <HintHead
                label="Reads"
                tip="Read calls of the sessions and their sub-agents. A file read twice counts twice."
              />
              <HintHead
                label="Size (chars)"
                tip="Characters of the text these reads returned, not the size of the files on disk."
              />
              {buckets && <ActivityHead unit="reads" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {categories.map((row) => (
              <TableRow key={row.category}>
                <TableCell className="font-mono text-xs">
                  {row.category}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {formatCount(row.reads)}
                </TableCell>
                <TableCell className="text-right font-mono">
                  {formatTokens(row.chars)}
                </TableCell>
                {buckets && (
                  <ActivityCell
                    values={row.activity}
                    buckets={buckets}
                    unit="reads"
                  />
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
