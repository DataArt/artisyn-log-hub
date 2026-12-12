/**
 * Constants and every fixed text of the shared OKF view (`OkfUsageView`): unit labels, the
 * wrong-format group titles and the tooltip texts. The repo tab counts sessions, the session tab
 * counts agents — the label comes from the response's `unit`.
 */
import type {
  OkfExternalOmittedReason,
  OkfFormatProblem,
  OkfUsageUnit,
} from '../../../../../models/repositories';

/** Hot-files rows shown before "Show all". */
export const OKF_HOT_FILES_TOP = 10;

/** Files shown per wrong-format group before "show all". */
export const OKF_FORMAT_FILES_TOP = 10;

/** Column label of the unit count. */
export const OKF_UNIT_LABEL: Record<OkfUsageUnit, string> = {
  sessions: 'Sessions',
  agents: 'Agents',
};

/** The summary line's lead and unit noun: "KB read in N of M sessions" / "… by N of M agents". */
export const OKF_SUMMARY_LEAD: Record<
  OkfUsageUnit,
  { lead: string; noun: string }
> = {
  sessions: { lead: 'KB read in', noun: 'sessions' },
  agents: { lead: 'KB read by', noun: 'agents' },
};

/** Tail of the explorer header after "X of Y files opened". */
export const OKF_EXPLORER_HEADER_TAIL: Record<OkfUsageUnit, string> = {
  sessions: '',
  agents: ' in this session',
};

export const OKF_FORMAT_GROUP_TITLE: Record<OkfFormatProblem, string> = {
  no_front_matter: 'No front matter',
  no_type: 'No "type" in the front matter',
  v01_timestamp: 'Old "timestamp" key (format 0.1)',
  deprecated: 'Deprecated',
  past_stale_after: 'Past its "stale after" date',
};

export const OKF_NO_SNAPSHOT_TEXT = 'No KB snapshot — update the hook.';
export const OKF_NO_SNAPSHOT_LINK = 'How to update';
export const OKF_OLD_HOOK_TEXT =
  'Update the hook to see versions and format problems.';
export const OKF_SEARCH_ROW_LABEL = 'searches across this folder';
export const OKF_MISSING_ROOT_LABEL = 'Not in this snapshot';
export const OKF_NOT_IN_GIT_LABEL = 'not in git';
export const OKF_ROOT_BUNDLE_LABEL = '(repository root)';

export const OKF_TIP_COST =
  'For each agent: the KB share of what it put into its context × what that context cost (input + cache write + cache read; output is not included). Assumes KB text is carried and re-read from the cache like the rest of the context. Spend = total cost of the same sessions.';
export const OKF_TIP_COST_ALL_PRICED = 'All reads in this period have a cost.';
export const OKF_TIP_READS =
  'Read and search (grep) calls that returned text of this file.';
export const OKF_TIP_TOKENS =
  'Bytes returned by those calls ÷ 4 — not the size of the file.';
export const OKF_TIP_SNAPSHOT =
  'The list of KB files as of this branch and date. "Never opened" is measured against it.';
export const OKF_TIP_MISSING =
  'Files that were read but are not in the snapshot shown: deleted, renamed, or on another branch.';
export const OKF_TIP_SEARCH =
  "Searches over the whole folder; not included in any file's numbers.";
/** Warning on a bundle root that lies inside another bundle. */
export function okfNestedBundleTip(root: string, outer: string): string {
  return `Nested KB: ${root}/index.md declares okf_version, so this folder is a separate KB inside ${outer} and its files are not counted there. If it is just a section of ${outer}, remove okf_version from its index.md.`;
}

export const OKF_TIP_FORMAT =
  'The format version each KB folder declares in its index.md (okf_version).';

// ── External KB bundles (2026-12-11 okf-external-kb-bundles) ───────────────────────────────

/** `OKF_EXTERNAL_BUNDLES_MAX` of the hook: external KBs tracked per session. */
export const OKF_EXTERNAL_BUNDLES_MAX = 10;

/** Lead of the chip every external bundle carries: "external · <absolute root>". */
export const OKF_EXTERNAL_CHIP_LEAD = 'external';

export const OKF_TIP_EXTERNAL =
  'External OKF bundle — outside this repository (absolute root path on the author’s machine).';
export const OKF_TIP_EXTERNAL_DROPPED = `The hook tracks at most ${OKF_EXTERNAL_BUNDLES_MAX} external KBs per session; reads of the others are not counted.`;
/** Note under the Versions rows when some are external. */
export const OKF_EXTERNAL_VERSIONS_NOTE: Record<OkfUsageUnit, string> = {
  sessions:
    'External rows: reference = newest snapshot of that bundle in the scoped sessions (any branch).',
  agents: 'External OKF bundle — outside this repository (absolute root path).',
};
export const OKF_EXTERNAL_NOT_IN_GIT_LABEL = 'not tracked in git';
export const OKF_EXTERNAL_GROUP_IN_REPO = 'In this repo';
export const OKF_EXTERNAL_GROUP_EXTERNAL = 'External';

/** Versions row of a left-out (stub) external bundle. */
export const OKF_EXTERNAL_LEFT_OUT_TEXT: Record<
  OkfExternalOmittedReason,
  string
> = {
  'max-files': 'left out: over OKF_SNAPSHOT_MAX_FILES',
  'max-bundles': `left out: over OKF_EXTERNAL_BUNDLES_MAX (${OKF_EXTERNAL_BUNDLES_MAX} per session)`,
};
export const OKF_TIP_EXTERNAL_LEFT_OUT =
  'The hook left this KB out whole (too many files, or past the per-session limit); the in-repo snapshot is not affected.';

/** Short suffix of a left-out bundle in the KB folder select. */
export const OKF_EXTERNAL_LEFT_OUT_SHORT: Record<
  OkfExternalOmittedReason,
  string
> = {
  'max-files': '⚠ left out (max files)',
  'max-bundles': '⚠ left out (max bundles)',
};

/** Summary chip: `1 external KB` / `N external KBs`. */
export function okfExternalCountText(n: number): string {
  return n === 1 ? '1 external KB' : `${n} external KBs`;
}

/** Summary warning: `+N external KB(s) not tracked (limit 10)`. */
export function okfExternalDroppedText(n: number): string {
  const noun = n === 1 ? 'external KB' : 'external KBs';
  return `+${n} ${noun} not tracked (limit ${OKF_EXTERNAL_BUNDLES_MAX})`;
}

/** Label of the KB folder select: `KB folder (N in this repo · M external)`. */
export function okfBundleSelectLabel(inRepo: number, external: number): string {
  return external > 0
    ? `KB folder (${inRepo} in this repo · ${external} external)`
    : `KB folder (${inRepo} in this repo)`;
}

/** Second sentence of the ≈ $ tooltip: how many reads have no cost. */
export function okfCostCoverageText(readsWithoutCost: number): string {
  return readsWithoutCost > 0
    ? `${readsWithoutCost} reads have no cost (their agent has no computed cost).`
    : OKF_TIP_COST_ALL_PRICED;
}

/** The collapsed Versions line. */
export function okfVersionsSummaryText(
  folders: number,
  older: number,
  currentFormat: string,
  leftOut = 0,
): string {
  const noun = folders === 1 ? 'KB folder' : 'KB folders';
  const tail = leftOut > 0 ? `, ${leftOut} left out` : '';
  if (older > 0) {
    return `${folders} ${noun}, ${older} older than the current format ${currentFormat}${tail}`;
  }
  if (leftOut > 0) return `${folders} ${noun}${tail}`;
  return folders === 1
    ? `1 ${noun}, on format ${currentFormat}`
    : `${folders} ${noun}, all on format ${currentFormat}`;
}

/** `1 file` / `N files`. */
export function okfFilesText(n: number): string {
  return n === 1 ? '1 file' : `${n} files`;
}
