// The npm dist-tags the server tracks for an AI tool.
/** The current releases of a tool. */
export interface ReleaseVersions {
  /** Newest version on the `latest` channel. */
  latest: string;
  /** Version on the `stable` channel, usually older. */
  stable: string;
}

// One append-only history entry: the release versions in effect from `effectiveFrom` on.
/** The releases that were current from one moment on. */
export interface AiToolVersionHistoryEntry {
  /** The releases that became current. */
  versions: ReleaseVersions;
  /**
   * When Log Hub first saw these releases, ISO 8601. It checks about once a day, so this can be
   * later than the release itself. They stay current until the next entry.
   */
  effectiveFrom: string;
}

// Response of `GET /api/v1/ai-tool-versions/:toolName`.
/** Releases of a tool over time. */
export interface AiToolVersionsResponse {
  /** Name of the tool, as requested. */
  toolName: string;
  /**
   * When Log Hub last read the versions, ISO 8601. Null when it never could, for example without
   * internet access.
   */
  fetchedAt: string | null;
  /** The releases in order of time. Empty when Log Hub could never read them. */
  history: AiToolVersionHistoryEntry[];
}
