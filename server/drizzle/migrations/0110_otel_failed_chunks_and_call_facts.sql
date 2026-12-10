-- 0110_otel_failed_chunks_and_call_facts: a durable record of every OTEL chunk upload that
-- failed on the server, and the per-call facts of a transcript request id (2026-12-10
-- otel-loss-waf-heal).
--
-- 1. New table otel_failed_chunks: one row per failed claude-otel upload_queue row (ingest
--    error, content-hash mismatch or quarantine). It outlives the queue row, which a later good
--    upload of the same file heals away, so the session's coverage hint can say that OTEL chunks
--    were lost on the server. Insert-only; a row that completes on an admin reprocess deletes
--    its record.
-- 2. Ten nullable columns on session_request_ids: the call time, model, token counts and
--    web-search count of each transcript request id, everything the per-call tier pricing reads.
--    No backfill: rows written before this migration (and by an older server) keep NULL until
--    the session is re-uploaded or recomputed.
--
-- No existing row is rewritten and no data is transformed.
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. CREATE TABLE with an FK takes a
-- brief SHARE ROW EXCLUSIVE lock on users; the new table is empty, so its indexes build
-- instantly. ADD COLUMN without a default is a catalog-only change (brief ACCESS EXCLUSIVE on
-- session_request_ids, no table rewrite). Migrations run at startup before the server takes
-- traffic.
-- Compatibility: an older server build ignores the table and inserts session_request_ids rows
-- without the new columns, which stay NULL.
-- Re-runnable: every statement is guarded (IF NOT EXISTS; COMMENT ON is idempotent).
-- Rollback: DROP TABLE otel_failed_chunks; ALTER TABLE session_request_ids DROP COLUMN each of
-- the ten columns.

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS otel_failed_chunks (
  queue_row_id integer PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id varchar(255) NOT NULL,
  reason varchar(32) NOT NULL,
  detail text,
  failed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_otel_failed_chunks_session_id ON otel_failed_chunks (session_id);
CREATE INDEX IF NOT EXISTS idx_otel_failed_chunks_failed_at ON otel_failed_chunks (failed_at);

COMMENT ON TABLE otel_failed_chunks IS 'One row per claude-otel upload_queue row that failed on the server (ingest error, content-hash mismatch or quarantine), written by the upload-queue worker. Outlives the queue row, so the session OTEL coverage can count chunks lost on the server. Deleted when the row completes on a reprocess, with the session''s child data, and by an hourly sweep after 30 days once no sessions row exists. Not exported.';
COMMENT ON COLUMN otel_failed_chunks.queue_row_id IS 'The upload_queue.id of the failed row. No FK: the queue row is deleted when a later upload heals it, the record stays.';
COMMENT ON COLUMN otel_failed_chunks.user_id IS 'The uploader (upload_queue.user_id).';
COMMENT ON COLUMN otel_failed_chunks.session_id IS 'The Claude session id string of the queue row (the root session for OTEL chunks). No FK: the session row may not exist yet.';
COMMENT ON COLUMN otel_failed_chunks.reason IS 'Why the row failed: ingest-error, content-hash-mismatch or quarantine.';
COMMENT ON COLUMN otel_failed_chunks.detail IS 'The queue row''s error message, truncated to 500 characters; NULL when there was none.';
COMMENT ON COLUMN otel_failed_chunks.failed_at IS 'When the row failed.';

ALTER TABLE session_request_ids
  ADD COLUMN IF NOT EXISTS call_at timestamptz,
  ADD COLUMN IF NOT EXISTS model varchar,
  ADD COLUMN IF NOT EXISTS input_tokens bigint,
  ADD COLUMN IF NOT EXISTS output_tokens bigint,
  ADD COLUMN IF NOT EXISTS cache_read_tokens bigint,
  ADD COLUMN IF NOT EXISTS cache_write_5m_tokens bigint,
  ADD COLUMN IF NOT EXISTS cache_write_1h_tokens bigint,
  ADD COLUMN IF NOT EXISTS input_tokens_fast bigint,
  ADD COLUMN IF NOT EXISTS output_tokens_fast bigint,
  ADD COLUMN IF NOT EXISTS web_search_requests bigint;

COMMENT ON COLUMN session_request_ids.call_at IS 'Timestamp of the first transcript line of this request id. NULL = written before these columns existed (or by an older server); filled on the next re-upload or recompute.';
COMMENT ON COLUMN session_request_ids.model IS 'Model of the call, information only: the call is priced at its owning session''s session_stats.model. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.input_tokens IS 'Input tokens of the call, from the usage of the last line of its message. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.output_tokens IS 'Output tokens of the call, from the usage of the last line of its message. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.cache_read_tokens IS 'Cache-read tokens of the call. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.cache_write_5m_tokens IS 'Cache-write tokens with the 5-minute TTL. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.cache_write_1h_tokens IS 'Cache-write tokens with the 1-hour TTL. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.input_tokens_fast IS 'The part of input_tokens billed at the fast-mode rate. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.output_tokens_fast IS 'The part of output_tokens billed at the fast-mode rate. NULL = not recorded (see call_at).';
COMMENT ON COLUMN session_request_ids.web_search_requests IS 'Web-search requests of the call (server_tool_use.web_search_requests). NULL = not recorded (see call_at).';
