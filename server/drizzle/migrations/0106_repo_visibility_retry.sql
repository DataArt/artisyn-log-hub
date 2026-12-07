-- Retry schedule of the repository visibility check: a failed check is retried after 10 min,
-- 1 h, 6 h, then every 24 h, instead of only after 24 h.
--
-- Additive only: two columns on the small cache table repo_visibility_probes. `failures` has a
-- constant default, which Postgres adds without a table rewrite; `next_check_at` is nullable
-- (NULL = due 24 h after checked_at, what rows written before this migration mean). No data is
-- changed. Lock profile: a brief ACCESS EXCLUSIVE lock on repo_visibility_probes (catalog-only).
-- Re-runnable: IF NOT EXISTS; COMMENT ON is idempotent.
-- Rollback: ALTER TABLE repo_visibility_probes DROP COLUMN failures, DROP COLUMN next_check_at.

ALTER TABLE repo_visibility_probes ADD COLUMN IF NOT EXISTS failures integer NOT NULL DEFAULT 0;
ALTER TABLE repo_visibility_probes ADD COLUMN IF NOT EXISTS next_check_at timestamptz;

COMMENT ON COLUMN repo_visibility_probes.failures IS 'Consecutive checks that ended unknown (timeout, offline, rate limit, …); 0 after a definite answer. Sets the retry delay.';
COMMENT ON COLUMN repo_visibility_probes.next_check_at IS 'When the repository is due for its next check (also the claim lease while a check runs); NULL = 24 h after checked_at.';
