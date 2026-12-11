-- 0111_effort_level_per_call: the per-(session, model, effort level) cost split of a session
-- (2026-12-11 effort-level-per-call).
--
-- 1. New table session_effort_costs: one row per (session, priced model, effort level), written
--    only by the session-cost recompute in the same pass as session_costs, so the per-level costs
--    of a session always sum to session_costs.cost. Empty after this migration: a session with no
--    rows reads as one not-reported bucket priced at session_costs.cost, so nothing is recomputed
--    here and no existing row is rewritten.
-- 2. session_call_tokens.calls (jsonb) gains two optional keys written by the ingest (no schema
--    change): effort (run-length [[level|null, count], ...]) and webSearchRequests (per call).
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. CREATE TABLE with an FK takes a
-- brief SHARE ROW EXCLUSIVE lock on sessions; the new table is empty, so its primary key builds
-- instantly. Migrations run at startup before the server takes traffic.
-- Compatibility: an older server build ignores the table and the new jsonb keys.
-- Re-runnable: every statement is guarded (IF NOT EXISTS; COMMENT ON is idempotent).
-- Rollback: DROP TABLE session_effort_costs.

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS session_effort_costs (
  session_id integer NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  model_id varchar(255) NOT NULL DEFAULT '',
  effort varchar(64) NOT NULL DEFAULT '',
  calls integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cache_read_tokens bigint NOT NULL DEFAULT 0,
  cache_write_tokens bigint NOT NULL DEFAULT 0,
  cost double precision,
  computed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_effort_costs_pkey PRIMARY KEY (session_id, model_id, effort)
);

COMMENT ON TABLE session_effort_costs IS 'Per-(session, model, effort level) split of a session''s stored cost, written only by the session-cost recompute in the same pass as session_costs; the rows of a session sum to session_costs.cost. A session with no rows reads as one not-reported bucket priced at session_costs.cost. Deleted with the session''s child data.';
COMMENT ON COLUMN session_effort_costs.session_id IS 'The session (sessions.id) the split belongs to.';
COMMENT ON COLUMN session_effort_costs.model_id IS 'The session''s priced model (session_costs.model_id); empty string when unknown.';
COMMENT ON COLUMN session_effort_costs.effort IS 'The effort level of the calls in this row as recorded in the transcript (low, medium, high, xhigh, max or an unknown value kept as-is); empty string = not reported, including the cost the per-call rows do not cover.';
COMMENT ON COLUMN session_effort_costs.calls IS 'Number of transcript calls (deduplicated assistant responses) at this level.';
COMMENT ON COLUMN session_effort_costs.input_tokens IS 'Input tokens of those calls.';
COMMENT ON COLUMN session_effort_costs.output_tokens IS 'Output tokens of those calls (fast-mode tokens included, they are a subset).';
COMMENT ON COLUMN session_effort_costs.cache_read_tokens IS 'Cache-read tokens of those calls.';
COMMENT ON COLUMN session_effort_costs.cache_write_tokens IS 'Cache-write tokens (5-minute plus 1-hour TTL) of those calls.';
COMMENT ON COLUMN session_effort_costs.cost IS 'USD cost attributed to this level (tier rate, fast surcharge and web search per call; the uncovered remainder goes to the not-reported row). NULL = the session is unpriced.';
COMMENT ON COLUMN session_effort_costs.computed_at IS 'When the recompute pass wrote this row.';
