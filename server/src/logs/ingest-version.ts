/**
 * Version of the server-side derivation of a stored log (DD-20 of
 * 2026-11-23-session-logs-streaming). Stored in `logs.ingest_version` next to `body_sha256`;
 * an identical re-upload is skipped only when the stored row was derived by this same version.
 *
 * Bump it on any change to the NDJSON parser, null stripping, `extractClaudeStats` or
 * `writeClaudeDerived` — every stored transcript is then re-processed on its next upload.
 *
 * 2: file changes of shell commands (`bashEditDiff`) count in the diff-based lines and the changed
 * paths.
 *
 * 3: the time of the last answer is saved (`session_stats.last_answer_at`) and the session's end
 * time is combined from it.
 *
 * Not bumped for binary-payload stubs (2026-12-10-strip-transcript-images): the extractor now
 * reads a stub's `bytes` first and falls back to the base64 data, so for every body stored
 * before the change (no stubs there) its output is identical — re-deriving would gain nothing
 * and would only rewrite pre-change rows on re-upload.
 */
export const INGEST_VERSION = 3;

/**
 * Ingest metadata `LogsService.upsert` writes next to the body (DD-18):
 * - `bodySha256` — sha256 hex of the staged raw body string (UTF-8), computed before parsing;
 * - `receivedAt` — `upload_queue.received_at` of the row, the "newer upload wins" key (DD-19).
 *
 * - `appendStartLine` — set only for an append row (`upload_queue.start_line`, DD-7 of
 *   2026-11-24-traffic-optimization): the lines are a delta starting at this record index, to be
 *   appended to the stored body. Its `bodySha256` is `null` (the hash covers only the delta).
 */
export interface UpsertIngestMeta {
  bodySha256: string | null;
  receivedAt: Date;
  appendStartLine?: number;
}
