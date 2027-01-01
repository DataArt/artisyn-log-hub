-- 0121_session_span_inputs: the two times that the end of a session is combined from.
--
-- 1. logs.activity_end_time: last real activity of the artisyn log.
-- 2. session_stats.last_answer_at: last answer of the claude transcript.
--
-- No backfill: NULL makes the server read the stored log of that one session at its next upload or
-- recompute. No index: both columns are read by session id only.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN without a default is a
-- catalog-only change.
-- Compatibility: an older server build ignores the columns.
-- Re-runnable: every statement is guarded; COMMENT ON is idempotent.

SET LOCAL lock_timeout = '5s';

ALTER TABLE logs
  ADD COLUMN IF NOT EXISTS activity_end_time timestamptz;

ALTER TABLE session_stats
  ADD COLUMN IF NOT EXISTS last_answer_at timestamptz;

COMMENT ON COLUMN logs.activity_end_time IS 'artisyn rows only: time of the last activity line other than SessionStart / SessionEnd; end_time is combined from it and session_stats.last_answer_at. NULL = not computed yet, or there is no such line.';
COMMENT ON COLUMN session_stats.last_answer_at IS 'Time of the last main-thread answer in the claude transcript of a root session. NULL = not computed yet, or there is no answer.';
