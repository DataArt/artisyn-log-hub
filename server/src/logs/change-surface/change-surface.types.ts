/**
 * Change surface — the shared contracts.
 *
 * Two families live here and they must not be confused:
 *
 * - **Wire shapes** (`ChangeSurfaceAggregate`, `ChangeSurfaceFileRow`,
 *   `ChangeSurfaceBucket`, `ChangeSurfaceTimeline`, `ChangeSurfaceReportData`) are
 *   what the four HTTP routes return. The client mirrors them in its own api module.
 * - **Internal shapes** (`ChangedPathFact`, `RawChangedPath`) never go on the wire.
 *   `RawChangedPath` is what the transcript extractor can produce before a repo root
 *   is known; `ChangedPathFact` is the normalised, per-`pathKey`-aggregated row that
 *   the writer stores and the loader reads back, so a single `computeChangeSurface()`
 *   serves ingest, one session, a report period and a chart bucket alike.
 *
 * Concentration is never stored — it is recomputed from the facts for every scope,
 * which is what keeps all five surfaces in agreement.
 */

/**
 * Fixed, cross-repository file taxonomy.
 *
 * Deliberately *not* the per-repo `fileCategories`/`classifyFile()` pair in
 * `claude-extractor.ts` — this axis has to be comparable between repositories, so it
 * is a closed set in code and lives server-side only.
 */
export type FileKind = 'source' | 'test' | 'config' | 'docs' | 'other';

/** Concentration bands, from the chart wireframe: `>= 60` / `40-59` / `< 40`. */
export type ChangeBand = 'focused' | 'mixed' | 'scattered';

/**
 * How a path came to be touched.
 *
 * `deleted` comes only from the recorded file changes of a shell command.
 */
export type ChangeKind = 'added' | 'modified' | 'deleted';

/** Bucket granularity accepted by the aggregate service; `none` = one fold only. */
export type ChangeSurfaceBucketSize = 'none' | 'hour' | 'day' | 'week';

/** The bucket sizes a *timeline* can be rendered at (`none` is not one of them). */
export type ChangeSurfaceTimelineBucket = Exclude<
  ChangeSurfaceBucketSize,
  'none'
>;

/**
 * Range span -> default bucket, in evaluation order: the first row whose
 * `maxSpanDays` is not exceeded wins. An explicit `bucket` query
 * param overrides this table; an unrecognised value is a `BadRequestException`.
 */
export const CHANGE_SURFACE_BUCKET_THRESHOLDS = [
  { maxSpanDays: 3, bucket: 'hour' },
  { maxSpanDays: 60, bucket: 'day' },
  { maxSpanDays: Infinity, bucket: 'week' },
] as const satisfies readonly {
  maxSpanDays: number;
  bucket: ChangeSurfaceTimelineBucket;
}[];

/**
 * Cap on the per-file rows returned by `GET .../change-surface/files`.
 * The *aggregate* endpoint is never capped, so no headline
 * number and no `sum(leaf +) === root +` identity can be affected by this limit — only the tree listing,
 * which says so explicitly when it trips.
 */
export const CHANGE_SURFACE_MAX_FILE_ROWS = 5000;

/**
 * Cap on the raw path rows a report/analytics scope may stream into TypeScript.
 * The loader selects one row more than this; if the extra row
 * comes back the result is flagged `truncated` and the surface renders a
 * "narrow the date range" notice instead of a silently partial union.
 */
export const CHANGE_SURFACE_MAX_SCOPE_ROWS = 400_000;

// Everything one scope's change surface is rendered from — a session, a session
// tree, a report period, a chart bucket or a group inside one.
//
// `computed: false` is the "never recomputed / repo root unknown" state and must
// render as *no data* on every surface, never as `0`.
/** Which files were changed and how far apart they are, for one session or for many together. */
export interface ChangeSurfaceAggregate {
  /**
   * Whether anything is known about the changes. When false, the numbers below are 0 or null and
   * mean "unknown", not "nothing changed".
   */
  computed: boolean;
  /**
   * Whether the root folder of the repository is known. When false, no file could be told to be
   * inside the repository, so all of them count as `outsideRepoFiles`.
   */
  repoRootKnown: boolean;
  /** Number of different files changed inside the repository. */
  changedFiles: number;
  /** Number of different folders that hold these files. */
  foldersTouched: number;
  /**
   * Names of the top-level folders of these files, in alphabetical order. `.` stands for files in
   * the root of the repository.
   */
  topLevelModules: string[];
  /**
   * How close together the changes are, from 0 (scattered) to 100 (in one place). Computed from how
   * evenly the files are spread over folders, the share of the largest folder, the number of
   * top-level folders and the distance between the folders. 1 to 5 files always give at least 60.
   * Null when no file inside the repository was changed.
   */
  concentration: number | null;
  /**
   * `concentration` in words: `focused` from 60, `mixed` from 40, `scattered` below. Null when
   * `concentration` is null.
   */
  band: ChangeBand | null;
  /**
   * `changedFiles` divided by `foldersTouched`. Null when no file inside the repository was
   * changed.
   */
  filesPerFolder: number | null;
  /**
   * Share of the changed files that are in the folder with the most of them, 0 to 1. Null when no
   * file inside the repository was changed.
   */
  largestFolderShare: number | null;
  /**
   * How evenly the files are spread over the folders, from 0 (one folder) to 1 (the same number in
   * each). Null when no file inside the repository was changed.
   */
  folderEntropyNorm: number | null;
  /**
   * Average distance between two of the touched folders, in steps up and down the folder tree. 0
   * for one folder. Null when no file inside the repository was changed.
   */
  meanPathDistanceHops: number | null;
  /** Number of folders with exactly one changed file. */
  singleFileFolders: number;
  /**
   * Depth of the deepest folder that contains all changed files; 0 is the root of the repository.
   * Null when no file inside the repository was changed.
   */
  commonAncestorDepth: number | null;
  /** Lines added in files inside the repository. */
  linesAdded: number;
  /** Lines removed in files inside the repository. */
  linesRemoved: number;
  /**
   * Number of changed files for which the added and removed lines are known, at least for a part of
   * the edits. When it is lower than `changedFiles`, the line counts are incomplete.
   */
  diffCoveredFiles: number;
  /** Number of changed files outside the repository. They are not in any other number here. */
  outsideRepoFiles: number;
  /** Lines added in the files outside the repository. */
  outsideRepoLinesAdded: number;
  /** Lines removed in the files outside the repository. */
  outsideRepoLinesRemoved: number;
  /** Changed files by file extension, the most files first. */
  byExtension: ChangeSurfaceExtensionRow[];
  /** Changed files by kind. */
  byFileKind: ChangeSurfaceFileKindRow[];
  /** Changed files by what happened to them. */
  byChangeKind: {
    /**
     * Number of files created in the scope, also those deleted later.
     */
    added: number;
    /** Number of changed files that existed before. */
    modified: number;
    /**
     * Number of deleted files. Known only when Claude Code recorded the file changes of the shell
     * command that deleted them. A file that was also created in the same scope counts in `added`.
     */
    deleted: number;
  };
  /** Changed files by folder, the most files first. */
  folderDistribution: ChangeSurfaceFolderRow[];
}

// One row of the display-only raw-extension axis.
/** Changed files with one extension. */
export interface ChangeSurfaceExtensionRow {
  /** File extension in lower case without the dot. Empty for files without one. */
  extension: string;
  /** Number of files. */
  files: number;
  /** Lines added in these files. */
  linesAdded: number;
  /** Lines removed in these files. */
  linesRemoved: number;
}

// One row of the fixed file-kind axis.
/** Changed files of one kind. */
export interface ChangeSurfaceFileKindRow {
  /** Kind of the files, derived from their path. */
  kind: FileKind;
  /** Number of files. */
  files: number;
  /** Share of all changed files, 0 to 1. */
  share: number;
  /** Lines added in these files. */
  linesAdded: number;
  /** Lines removed in these files. */
  linesRemoved: number;
}

// One row of the touched-folder distribution.
/** Changed files in one folder. */
export interface ChangeSurfaceFolderRow {
  /** Path of the folder from the root of the repository. `.` stands for the root. */
  folder: string;
  /** Number of files. */
  files: number;
  /** Lines added in these files. */
  linesAdded: number;
  /** Lines removed in these files. */
  linesRemoved: number;
}

// One path in the per-file listing behind the tab's file tree.
//
// `relPath === null` means the row could not be normalised — it is either outside
// the repo or was recorded before any repo root was known; the tab groups those under
// an explicit "Outside repo / unnormalised" node rather than dropping them.
/** One changed file. */
export interface ChangeSurfaceFileRow {
  /** Path as the edit gave it, usually an absolute path on the computer of the user. */
  rawPath: string;
  /**
   * Path from the root of the repository. Null when the file is outside of it, or when the root
   * folder of the repository is not known.
   */
  relPath: string | null;
  /**
   * Folder of the file, from the root of the repository. `.` stands for the root. Null when the
   * file is outside of it, or when the root folder of the repository is not known.
   */
  folder: string | null;
  /** Kind of the file, derived from its path. Null when `relPath` is null. */
  fileKind: FileKind | null;
  /**
   * File extension in lower case without the dot, empty when it has none. Null when `relPath` is
   * null.
   */
  extension: string | null;
  /**
   * What happened to the file. When several edits did different things, `added` wins, then
   * `deleted`, whatever their order. `deleted` is known only when Claude Code recorded the file
   * changes of the shell command.
   */
  changeKind: ChangeKind;
  /** Number of edits of the file, by the file tools and by shell commands. */
  editCalls: number;
  /** Number of these edits whose added and removed lines are known. */
  diffCoveredCalls: number;
  /** Lines added by the edits that `diffCoveredCalls` counts. */
  linesAdded: number;
  /** Lines removed by the edits that `diffCoveredCalls` counts. */
  linesRemoved: number;
  /**
   * Whether the file is outside the repository, or the root folder of the repository is not known.
   */
  outsideRepo: boolean;
}

// One point of the analytics timeline / the report's weekly series.
/** The changes of the sessions that started in one time bucket. */
export interface ChangeSurfaceBucket {
  /** Start of the bucket in UTC, ISO 8601. A week starts on Monday. */
  bucketStart: string;
  /** Number of sessions that changed files. The others are not counted. */
  sessions: number;
  /** Ids of these sessions. */
  sessionIds: string[];
  /**
   * How close together the changes are, from 0 (scattered) to 100 (in one place). Null when only
   * files outside the repository were changed.
   */
  concentration: number | null;
  /** Number of different files changed inside the repository. */
  changedFiles: number;
  /** Number of different folders that hold these files. */
  foldersTouched: number;
  /** Number of different top-level folders of these files. */
  topLevelModules: number;
  /** Lines added in these files. */
  linesAdded: number;
  /** Lines removed in these files. */
  linesRemoved: number;
}

// Response of `GET /api/v1/repositories/:repoId/analytics/change-surface`.
/** Changes of the sessions of a repository over time. */
export interface ChangeSurfaceTimeline {
  /** Length of a bucket: the one asked for, or the one chosen by the length of the period. */
  bucket: ChangeSurfaceTimelineBucket;
  /** The buckets in order of time. A bucket in which no session changed files is left out. */
  buckets: ChangeSurfaceBucket[];
  /** The same by group, the group with the most changed files first. Null without `groupBy`. */
  groups:
    | {
        /**
         * Group: a branch (`no branch` for none), an email address, or the value of the attribute
         * or tag. `Unattributed` stands for sessions without any attributes, `Not determined` for
         * those without a value of this one, `__untagged__` for those without the tag.
         */
        key: string;
        /** The group as text for people. Differs from `key` for sessions without the tag. */
        label: string;
        /** The buckets of the group in order of time, without the empty ones. */
        buckets: ChangeSurfaceBucket[];
      }[]
    | null;
}

// The exact (lower) medians, over change-having sessions.
/**
 * Typical values of one session: medians over the sessions that changed files. For an even number
 * of sessions, the lower of the two middle values.
 */
export interface ChangeSurfaceMedians {
  /** Changed files. */
  changedFiles: number;
  /** Folders with changed files. */
  foldersTouched: number;
  /**
   * How close together the changes are, 0 to 100. Null when no session changed a file inside the
   * repository.
   */
  concentration: number | null;
  /** Changed files per folder. */
  filesPerFolder: number;
  /** Top-level folders with changed files. */
  topLevelModules: number;
  /** How evenly the files are spread over the folders, 0 to 1. */
  folderEntropyNorm: number;
  /** Share of the touched folders that have exactly one changed file, 0 to 1. */
  singleFileFolderShare: number;
}

// The `repo_code_inventory` snapshot a report's `%` indicators divide by.
/** Size of the repository, as the hook counted the files that git tracks. */
export interface ChangeSurfaceInventory {
  /** When the files were counted, ISO 8601. */
  capturedAt: string;
  /** Git branch on which they were counted. Null when unknown. */
  branch: string | null;
  /** Number of files that git tracks. */
  trackedFiles: number;
  /** Lines in the text files among them. */
  trackedLines: number;
  /** Number of binary files among them, whose lines are not counted. */
  trackedBinaryFiles: number;
}

// Response of `GET /api/v1/repositories/:repoId/reports/change-surface`.
/** Changes of the sessions of a repository in a period. */
export interface ChangeSurfaceReportData {
  /** All changes of the period together. A file changed by several sessions counts once. */
  repo: ChangeSurfaceAggregate;
  /** Number of sessions that changed files inside the repository. */
  sessionsWithChanges: number;
  /**
   * Number of sessions that changed no file inside the repository, or about which nothing is known.
   */
  noChangeSessions: number;
  /** Typical values of one session. Null when no session changed files. */
  perSessionMedian: ChangeSurfaceMedians | null;
  /**
   * Size of the repository at the end of the period, from the latest count before it. Null when it
   * was never counted before that.
   */
  inventory: ChangeSurfaceInventory | null;
  /**
   * Changed files divided by the files in the repository. Can be above 1. Null when `inventory` is
   * null or empty.
   */
  shareOfTrackedFiles: number | null;
  /**
   * Added lines divided by the lines in the repository. Can be above 1. Null when `inventory` is
   * null or empty.
   */
  shareOfTrackedLines: number | null;
  /** The same by group, the group with the most changed files first. Null without `groupBy`. */
  groups:
    | {
        /**
         * Group: a branch (`no branch` for none), an email address, or the value of the attribute
         * or tag. `Unattributed` stands for sessions without any attributes, `Not determined` for
         * those without a value of this one, `__untagged__` for those without the tag.
         */
        key: string;
        /** The group as text for people. Differs from `key` for sessions without the tag. */
        label: string;
        /** Number of sessions of the group in the period, also those that changed no file. */
        sessions: number;
        /** All changes of the group together. */
        aggregate: ChangeSurfaceAggregate;
        /**
         * Changed files of the group divided by the files in the repository. Null when `inventory`
         * is null or empty.
         */
        shareOfTrackedFiles: number | null;
      }[]
    | null;
  /**
   * The period by weeks in order of time. A session belongs to the week in which it started. A week
   * in which no session changed files is left out.
   */
  buckets: {
    /** Start of the week, Monday in UTC, ISO 8601. */
    bucketStart: string;
    /** Number of sessions that changed files. */
    sessions: number;
    /**
     * How close together the changes of the week are, 0 to 100. Null when only files outside the
     * repository were changed.
     */
    concentration: number | null;
  }[];
  // `true` when the period hit {@link CHANGE_SURFACE_MAX_SCOPE_ROWS} and the union above is
  // a prefix of it rather than all of it. The report then says "period too large — narrow
  // the date range" instead of presenting a silently partial union as a whole one.
  /**
   * Whether the period had more than 400,000 records of a file changed by a session or sub-agent,
   * of which only a part is counted. Choose a shorter period then.
   */
  truncated: boolean;
}

/**
 * One logical changed path, already normalised and aggregated by `pathKey`.
 * This is the row `session_changed_paths` stores and the row
 * `loadScopedChangedPaths()` reads back, so the DB round-trip is shape-preserving.
 */
export interface ChangedPathFact {
  /** `NOT NULL` row identity — one row per logical path per session. */
  pathKey: string;
  /** First raw spelling seen for this key, truncated to 1024 chars. */
  rawPath: string;
  /** Display, original case; `null` when outside the repo or the root is unknown. */
  relPath: string | null;
  /** Case-folded `relPath` — the distinctness key across sessions. */
  relPathKey: string | null;
  /** Display folder; `'.'` for a repo-root file. */
  folder: string | null;
  /** Case-folded `folder` — the `GROUP BY` key. */
  folderKey: string | null;
  /** Case-folded first segment; `'.'` for a repo-root file. */
  topModuleKey: string | null;
  /** Segment count of `folder` (`0` for `'.'`). */
  depth: number | null;
  fileKind: FileKind | null;
  /** Lowercased, no dot; `''` when the file has none. */
  extension: string | null;
  outsideRepo: boolean;
  changeKind: ChangeKind;
  editCalls: number;
  /** Edit calls whose `+`/`-` are backed by a real diff, never a fabricated `0/0`. */
  diffCoveredCalls: number;
  linesAdded: number;
  linesRemoved: number;
}

/**
 * What `claude-extractor.ts` emits, before a repo root is known.
 * The writer maps `RawChangedPath[] + roots ->
 * ChangedPathFact[]`.
 */
export interface RawChangedPath {
  rawPath: string;
  editCalls: number;
  diffCoveredCalls: number;
  linesAdded: number;
  linesRemoved: number;
  /** Drives `changeKind`. */
  createdByAnyCall: boolean;
  /** A shell command deleted the file. A creation by any call wins. */
  deletedByAnyCall: boolean;
}
