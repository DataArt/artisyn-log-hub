/**
 * OKF usage — response shapes of the OKF tab (session and repo routes, one `OkfUsageResponse`)
 * and of the facts route. The tab types are mirrored in `client/src/models/repositories.ts`;
 * keep the two in sync.
 */

/** Kind of access stored in `session_okf_access.op`. */
export type OkfOp = 'read' | 'grep' | 'list' | 'write';

/**
 * FR-7 per-article format hints (advice, never a warning): `no_front_matter` — the article has
 * no front-matter block; `no_type` — it has one without a `type` key; `v01_timestamp` — it uses
 * the OKF v0.1 `timestamp` key and no `generated` key.
 */
export type OkfArticleHint = 'no_front_matter' | 'no_type' | 'v01_timestamp';

/** `GET /api/v2/okf-usage/facts` (API key, owner only). */
export interface OkfFactsResponse {
  sessionId: string;
  startedAt: string | null;
  prompts: string[];
  agents: {
    id: string;
    parentId: string | null;
    prompt: string;
    kbReads: {
      path: string;
      bytes: number;
      calls: number;
      ownEditBytes: number;
      size: number | null;
    }[];
    kbSeq: string[];
    otherReadsTop: { path: string; bytes: number }[];
    changes: string[];
    /**
     * 2026-11-03 OKF value signals: the agent's KB and code accesses in call order, rebuilt on
     * demand from `extractOkfDetail(...).seq`. Server-only field; optional for older consumers.
     */
    accessSeq?: OkfFactsSeqItem[];
  }[];
  tree: { changes: string[]; reads: string[]; runs: string[] };
}

/** One element of `OkfFactsResponse.agents[].accessSeq` (DD-1a `OkfSeqItem`). */
export interface OkfFactsSeqItem {
  /** 1-based call ordinal within the agent (DD-2). */
  ord: number;
  op: 'kb_read' | 'kb_search' | 'kb_write' | 'read' | 'search' | 'write';
  path: string;
  offset?: number;
  limit?: number;
  pattern?: string;
  /** New pointers of a single-article KB read (DD-9). */
  newPointers?: string[];
  /** Search items: the call's result was a hit (package 3, additive). */
  hit?: boolean;
}

// ── OKF tab: summary line and four views ───────────────────────────────────────────────────────

export type OkfUsageUnit = 'sessions' | 'agents';

export type OkfFormatProblem =
  | 'no_front_matter'
  | 'no_type'
  | 'v01_timestamp'
  | 'deprecated'
  | 'past_stale_after';

/** One file of a knowledge base. */
export interface OkfUsageFile {
  /**
   * Root folder of the knowledge base that holds the file. For one outside the repository: its
   * absolute path.
   */
  bundle: string;
  /**
   * Path from the root of the repository. For a knowledge base outside of it: `ext:<absolute root
   * folder>/<path in the knowledge base>`.
   */
  path: string;
  /**
   * Whether the file is in the snapshot. False for a file that was read but is not listed there.
   */
  inSnapshot: boolean;
  /**
   * Whether it is an `index.md` or `log.md`, which lists or records articles and is not one itself.
   */
  index: boolean;
  /** Number of readers (see `unit`) that read it. 0 when nobody did. */
  units: number;
  /** Number of reads. */
  reads: number;
  /**
   * Estimated tokens these reads added to the context: a quarter of the returned bytes. Can have a
   * fraction.
   */
  tokens: number;
  /**
   * Estimated cost of these reads in US dollars, 0 without reads. Null when the file was read but
   * no read has a known cost.
   */
  cost: number | null;
}

/** One folder of a knowledge base. */
export interface OkfUsageFolder {
  /**
   * Root folder of the knowledge base that holds the folder. For one outside the repository: its
   * absolute path.
   */
  bundle: string;
  /** Path of the folder, in the form of the file paths, ending in `/`. */
  path: string;
  /**
   * Number of readers that read or searched anything in the folder or below it. Reads of files that
   * are not in the snapshot are not counted here.
   */
  units: number;
  /**
   * Searches over exactly this folder, which cannot be assigned to a file. Null when there were
   * none.
   */
  search: {
    /** Number of readers that searched. */
    units: number;
    /** Number of searches. */
    reads: number;
    /** Estimated tokens the results added to the context: a quarter of the returned bytes. */
    tokens: number;
    /** Estimated cost of the searches in US dollars. Null when none has a known cost. */
    cost: number | null;
  } | null;
}

/** Format version of one knowledge base. */
export interface OkfUsageVersionRow {
  /** Root folder of the knowledge base. For one outside the repository: its absolute path. */
  root: string;
  /** Number of its files. */
  files: number;
  /** Version that its `index.md` declares. Null when it declares none. */
  okfVersion: string | null;
  /** Whether this version is older than `currentFormat`, not declared or not readable. */
  older: boolean;
  /** Whether git ignores the knowledge base. Such a one is never shown with `teamId`. */
  ignored: boolean;
  /** Present, and true, when the knowledge base is outside the repository. */
  external?: true;
}

/** Stub reason of an external KB whose files were left out by the hook. */
export type OkfExternalOmittedReason = 'max-files' | 'max-bundles';

// One external KB root of the view (`OkfUsageResponse.externalBundles`).
/** A knowledge base outside the repository. */
export interface OkfUsageExternalBundle {
  /**
   * Absolute path of its root folder on the computer of the user, with forward slashes. Use it as
   * the `bundle` filter.
   */
  key: string;
  /** When its list of files was taken, ISO 8601. */
  takenAt: string;
  /** Whether git does not track the folder on the computer of the user. */
  ignored: boolean;
  /**
   * Why the hook left out its files: `max-files` (the knowledge base has too many) or `max-bundles`
   * (there are too many knowledge bases). Absent when the files are listed.
   */
  omitted?: OkfExternalOmittedReason;
}

/** Problems in the headers of the articles. */
export interface OkfUsageFormat {
  /** Number of articles checked. */
  articles: number;
  /** Number of `index.md` and `log.md` files, which are not checked. */
  indexFiles: number;
  /** Number of articles with at least one problem. */
  withProblems: number;
  /** The articles by problem. An article with several problems is in several groups. */
  groups: {
    /**
     * The problem: `no_front_matter` (the file has no header), `no_type` (the header has no
     * `type`), `v01_timestamp` (it uses the `timestamp` of format version 0.1), `deprecated` (the
     * article is marked as deprecated) or `past_stale_after` (the date after which it counts as
     * outdated has passed or cannot be read).
     */
    problem: OkfFormatProblem;
    /** The articles with this problem. */
    files: {
      /** Path of the article, as in `files` of the answer. */
      path: string;
      /**
       * For a deprecated article: the article that replaces it, as its header says. Absent when it
       * names none.
       */
      supersededBy?: string;
    }[];
  }[];
}

/** Which files of the knowledge bases were read, how often and at what cost. */
export interface OkfUsageResponse {
  /**
   * What is counted as a reader: `agents` (the session itself and each of its sub-agents) in the
   * answer for a session, `sessions` in the answer for a repository.
   */
  unit: OkfUsageUnit;
  /**
   * The list of knowledge base files that the figures are matched with: that of the session. For a
   * repository, that of the last started session of the period on a branch named `main` or
   * `master`, or on any branch when there is none. Null when the hook reported none; everything
   * else is then empty.
   */
  snapshot: {
    /** Git branch the list was taken on. Null when unknown. */
    branch: string | null;
    /** When the list was taken, ISO 8601. */
    takenAt: string;
    /**
     * Whether the list holds the headers of the files. Without them `versions` is empty and
     * `format` is null. An old hook does not send them.
     */
    hasMeta: boolean;
  } | null;
  /**
   * Root folders of the knowledge bases inside the repository, in alphabetical order. The `bundle`
   * filter does not shorten this list.
   */
  bundleRoots: string[];
  /**
   * Knowledge bases outside the repository that the hook reported for these sessions, also those
   * nobody read, ordered by `key`. The `bundle` filter does not shorten this list.
   */
  externalBundles: OkfUsageExternalBundle[];
  /**
   * Number of further knowledge bases outside the repository that the hook only counted, because
   * there were too many. Always 0 with `teamId`.
   */
  externalBundlesDropped: number;
  /**
   * Newest version of the Open Knowledge Format known to Log Hub, with which `versions` compares.
   */
  currentFormat: string;
  /** All reads together. */
  summary: {
    /** Number of readers (see `unit`) that read or searched anything in a knowledge base. */
    unitsRead: number;
    /** Number of all readers, also those that read none. */
    unitsTotal: number;
    /** Number of reads and searches in the knowledge bases. */
    reads: number;
    /**
     * Estimated tokens these reads added to the context: a quarter of the returned bytes. Can have
     * a fraction.
     */
    tokens: number;
    /**
     * Estimated cost of these reads in US dollars. For each session and sub-agent: its cost of
     * input, cache writes and cache reads, multiplied by the share that the tokens of the reads
     * have in its input and cache write tokens. Null when no read has a known cost.
     */
    cost: number | null;
    /** Number of reads that `cost` leaves out, because the cost of the reader is unknown. */
    readsWithoutCost: number;
    /**
     * Cost of the same sessions and their sub-agents in US dollars, to compare `cost` with. Calls
     * outside the transcripts and parts without a known cost are left out, so it can be lower than
     * `totalCost` in the session list. Null when no part has a known cost.
     */
    spend: number | null;
  };
  /** The knowledge bases with their format version. Empty when `snapshot.hasMeta` is false. */
  versions: OkfUsageVersionRow[];
  /** Problems in the headers of the articles. Null when `snapshot.hasMeta` is false. */
  format: OkfUsageFormat | null;
  /**
   * The files of the knowledge bases, also those nobody read, ordered by path. Files that were read
   * but are not in the snapshot are here too.
   */
  files: OkfUsageFile[];
  /** The folders of the knowledge bases, ordered by path. */
  folders: OkfUsageFolder[];
  /**
   * Number of readers that read a file which is not in the snapshot, for example because it was
   * moved or is on another branch.
   */
  notInSnapshotUnits: number;
}
