import { BadRequestException } from '@nestjs/common';

/**
 * Metadata validation of the log-ingest routes (public-deploy hardening, FR-9/FR-10).
 *
 * The allowed values are the union of what every released hook sends (measured, see the task's
 * `research/ingest-limits.md`), so no real hook can trigger these 400s — and the hook's
 * "unknown 400 over a gzip body ⇒ stop compressing" latch is never hit by them.
 */

/** `type` values released hooks upload on `POST /api/v2/logs*`. */
export const UPLOAD_LOG_TYPES: readonly string[] = [
  'artisyn',
  'claude',
  'claude-subagent',
  'claude-otel',
  'tool-calls',
];

/** `sessionId`: 1–255 characters, no path separators, whitespace or control characters. */
export const UPLOAD_SESSION_ID_RE = /^[A-Za-z0-9._:@-]{1,255}$/;

/** `uploadId` of a chunked upload: a UUID (the hook sends `crypto.randomUUID()`). */
export const UPLOAD_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 400 naming the field when `type` is not one of {@link UPLOAD_LOG_TYPES}. */
export function assertUploadLogType(logType: string): void {
  if (!UPLOAD_LOG_TYPES.includes(logType)) {
    throw new BadRequestException(
      `Invalid type query parameter: expected one of ${UPLOAD_LOG_TYPES.join(', ')}`,
    );
  }
}

/** 400 naming the field when `sessionId` does not match {@link UPLOAD_SESSION_ID_RE}. */
export function assertUploadSessionId(sessionId: string): void {
  if (!UPLOAD_SESSION_ID_RE.test(sessionId)) {
    throw new BadRequestException(
      'Invalid sessionId query parameter: expected 1-255 characters from A-Z a-z 0-9 . _ : @ -',
    );
  }
}

/** 400 naming the field when `uploadId` is not a UUID. */
export function assertUploadId(uploadId: string): void {
  if (!UPLOAD_ID_RE.test(uploadId)) {
    throw new BadRequestException(
      'Invalid uploadId query parameter: expected a UUID',
    );
  }
}
