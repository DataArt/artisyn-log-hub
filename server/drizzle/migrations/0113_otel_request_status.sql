-- 0113_otel_request_status: the api_request `request_status` of Claude Code 2.1.349+
-- (2026-12-17 cc-2-1-349-compat).
--
-- Claude Code 2.1.349 reports a try whose response broke ('failed') or was stopped ('cancelled')
-- as its own api_request with its own request_id and cost. That request_id never reaches the
-- transcript (only the retry's does), so the OTEL facts classified the try as hidden. The new
-- nullable column lets the classifier put such a try into the thread that made it.
--
-- 1. otel_calls.request_status: varchar(64), NULL = completed or not reported (Claude Code before
--    2.1.349). No backfill: rows written before this migration keep NULL and classify exactly as
--    before; a chunk projected again later fills the value.
-- otel_api_calls is deliberately unchanged: its utility cost is what adds the broken try to the
-- session total (the transcript-based main cost never holds it).
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN of a nullable column
-- without a default is a catalog-only change (brief ACCESS EXCLUSIVE lock, no table rewrite).
-- Compatibility: an older server build ignores the column.
-- Re-runnable: every statement is guarded (IF NOT EXISTS; COMMENT ON is idempotent).
-- Rollback: ALTER TABLE otel_calls DROP COLUMN request_status.

SET LOCAL lock_timeout = '5s';

ALTER TABLE otel_calls ADD COLUMN IF NOT EXISTS request_status varchar(64);

COMMENT ON COLUMN otel_calls.request_status IS 'request_status attribute of the api_request (Claude Code 2.1.349+): failed or cancelled for a try whose response broke or was stopped (its request_id never reaches the transcript, so it is classified by query_source into its own thread instead of hidden); NULL = completed or not reported.';
