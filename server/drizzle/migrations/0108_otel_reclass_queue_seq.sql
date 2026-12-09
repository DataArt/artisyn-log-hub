-- 0108_otel_reclass_queue_seq: the OTEL seq a queued reclassification covers (2026-12-09
-- nightly-scenarios-flakes). A transcript's reclassification used to confirm every OTEL call the
-- root held when the projection tick drained the row, so realtime data that landed between the
-- transcript commit and the tick was marked as seen by a transcript that never held it. The
-- queue row now records the root's otel_session_state.seq at enqueue time; the reclassification
-- confirms calls up to it only.
--
-- One nullable column, no default: no existing row is rewritten and no data is transformed.
-- Existing rows keep NULL, which means "covers everything written so far" - the old behaviour.
-- Lock profile: ADD COLUMN without a default is a catalog-only change (brief ACCESS EXCLUSIVE on
-- a small queue table). Migrations run at startup before the server takes traffic.
-- Compatibility: an older server build inserts rows without the column (NULL, old behaviour) and
-- never reads it.
-- Re-runnable: ADD COLUMN IF NOT EXISTS; COMMENT ON is idempotent.
-- Rollback: ALTER TABLE otel_reclass_queue DROP COLUMN otel_seq.

ALTER TABLE otel_reclass_queue ADD COLUMN IF NOT EXISTS otel_seq bigint;

COMMENT ON COLUMN otel_reclass_queue.otel_seq IS 'The root''s otel_session_state.seq when the transcript that queued this row was processed (0 = no OTEL data yet): the reclassification confirms calls with first_seq up to it, so later OTEL data stays provisional. NULL = covers everything written so far (idle-root finalising, or a row queued by an older server). A second enqueue keeps the larger value; NULL stays NULL.';
