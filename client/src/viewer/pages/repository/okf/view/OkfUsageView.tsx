/**
 * The shared OKF view of the repository tab and the session tab: a summary line and four views —
 * Versions, Wrong format, Hot files and Explorer. The tabs only fetch and pass `data`; the unit
 * (sessions / agents) comes from `data.unit`.
 *
 * Without a KB snapshot the whole view is one line. For a snapshot from a hook that sends no
 * metadata, one line replaces Versions and Wrong format; the rest works as usual. Below `56rem`
 * of its own width (a container query — the session pane is narrower than the viewport) the
 * pairs stack: Versions, Wrong format, Hot files, Explorer.
 *
 * External KB bundles (outside the session repository) are counted by the server like in-repo
 * ones; the view marks them with the "external · <absolute root>" chip everywhere and lists them
 * after the in-repo ones. In team views the server already left out the hidden ones.
 */
import { useMemo } from 'react';
import type { OkfUsageResponse } from '../../../../../models/repositories';
import { OkfExplorer } from './OkfExplorer';
import { OkfHotFilesTable } from './OkfHotFilesTable';
import { OkfNoSnapshotLine } from './OkfNoSnapshotLine';
import { OkfSummaryLine } from './OkfSummaryLine';
import { OkfOldHookLine, OkfVersionsBlock } from './OkfVersionsBlock';
import { OkfWrongFormatBlock } from './OkfWrongFormatBlock';

/** Absolute roots of every external bundle of the view (keys and nested bundle roots). */
function externalRootsOf(data: OkfUsageResponse): string[] {
  const roots = new Set(data.externalBundles.map((b) => b.key));
  for (const v of data.versions) if (v.external === true) roots.add(v.root);
  return [...roots];
}

export function OkfUsageView({ data }: { data: OkfUsageResponse }) {
  const externalRoots = useMemo(() => externalRootsOf(data), [data]);
  if (data.snapshot === null) return <OkfNoSnapshotLine />;

  return (
    <div className="@container space-y-3">
      <OkfSummaryLine
        unit={data.unit}
        summary={data.summary}
        snapshot={data.snapshot}
        externalCount={data.externalBundles.length}
        externalDropped={data.externalBundlesDropped}
      />
      {data.snapshot.hasMeta && data.format !== null ? (
        <div className="grid grid-cols-1 items-start gap-3 @[56rem]:grid-cols-2">
          <OkfVersionsBlock
            versions={data.versions}
            currentFormat={data.currentFormat}
            externalBundles={data.externalBundles}
            unit={data.unit}
          />
          <OkfWrongFormatBlock
            format={data.format}
            externalRoots={externalRoots}
          />
        </div>
      ) : (
        <OkfOldHookLine />
      )}
      <div className="grid grid-cols-1 items-start gap-3 @[56rem]:grid-cols-[minmax(0,4fr)_minmax(0,3fr)]">
        <OkfHotFilesTable
          files={data.files}
          unit={data.unit}
          readsWithoutCost={data.summary.readsWithoutCost}
        />
        <OkfExplorer
          files={data.files}
          folders={data.folders}
          versions={data.versions}
          unit={data.unit}
          notInSnapshotUnits={data.notInSnapshotUnits}
        />
      </div>
    </div>
  );
}
