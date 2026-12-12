/**
 * The one label of an external KB bundle in the OKF view: the chip "external · <absolute root>"
 * ("/" on every OS), and a KB path shown as that chip + the path inside the bundle. In-repo
 * paths render unchanged.
 */
import type { OkfExternalOmittedReason } from '../../../../../models/repositories';
import { splitOkfExternalPath } from './okf-external-path';
import { OkfTip } from './OkfTip';
import {
  OKF_EXTERNAL_CHIP_LEAD,
  OKF_EXTERNAL_LEFT_OUT_TEXT,
  OKF_EXTERNAL_NOT_IN_GIT_LABEL,
  OKF_TIP_EXTERNAL_LEFT_OUT,
} from './okf-view-text';

export function OkfExternalChip({
  root,
  className = '',
}: {
  root: string;
  className?: string;
}) {
  return (
    <span
      data-testid="okf-external-chip"
      data-root={root}
      title={root}
      className={`inline-flex min-w-0 max-w-full items-baseline gap-1 overflow-hidden rounded border border-indigo-300 bg-indigo-50 px-1.5 py-px text-[11px] text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200 ${className}`}
    >
      <span className="shrink-0 font-sans">{OKF_EXTERNAL_CHIP_LEAD} ·</span>
      <span className="truncate font-mono">{root}</span>
    </span>
  );
}

/** "not tracked in git" chip of an external bundle (gitignored or a plain folder). */
export function OkfExternalNotInGitChip({
  shrinkable = false,
}: {
  /** In a narrow column (Explorer) the chip may shrink and truncate instead of overflowing. */
  shrinkable?: boolean;
}) {
  return (
    <span
      data-testid="okf-external-not-in-git"
      title={OKF_EXTERNAL_NOT_IN_GIT_LABEL}
      className={`${shrinkable ? 'min-w-0 truncate' : 'shrink-0'} rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground`}
    >
      {OKF_EXTERNAL_NOT_IN_GIT_LABEL}
    </span>
  );
}

/** Warning of a left-out (stub) external bundle, naming the cap. */
export function OkfExternalLeftOut({
  reason,
}: {
  reason: OkfExternalOmittedReason;
}) {
  return (
    <span
      data-testid="okf-external-left-out"
      data-reason={reason}
      className="inline-flex items-baseline gap-1 text-amber-700 dark:text-amber-400"
    >
      ⚠ {OKF_EXTERNAL_LEFT_OUT_TEXT[reason]}
      <OkfTip testId="okf-tip-external-left-out" label="About left-out KBs">
        {OKF_TIP_EXTERNAL_LEFT_OUT}
      </OkfTip>
    </span>
  );
}

/**
 * A KB path: an external one (`ext:<root>/<rel>`) as chip + `rel` on two lines when `stacked`,
 * else on one; any other path as monospace text. `roots` = the external bundle roots it may lie
 * under (the deepest one wins).
 */
export function OkfPathLabel({
  path,
  roots,
  stacked = false,
}: {
  path: string;
  roots: readonly string[];
  stacked?: boolean;
}) {
  const parts = splitOkfExternalPath(path, roots);
  if (parts === null) {
    return (
      <span title={path} className="break-all font-mono">
        {path}
      </span>
    );
  }
  return (
    <span
      title={`${parts.root}/${parts.rel}`}
      className={
        stacked
          ? 'flex min-w-0 flex-col items-start gap-0.5'
          : 'inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-1'
      }
    >
      <OkfExternalChip root={parts.root} />
      <span className="break-all font-mono">{parts.rel}</span>
    </span>
  );
}
