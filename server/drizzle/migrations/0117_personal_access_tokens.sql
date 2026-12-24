-- 0117_personal_access_tokens: storage for read-only personal access tokens (PATs).
--
-- 1. personal_access_tokens: the tokens, as hashes. The value of a token is never stored.
-- 2. pat_usage_hourly: how many requests each token made per hour, for the admin's usage page.
-- 3. users.pat_allowed: the per-user switch of an admin. Off for everybody.
--
-- The installation-wide PAT settings are one row (key 'pat') of server_settings, which exists since
-- 0116; a missing row means PATs are off, so nothing is inserted here.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN with a constant default
-- is a catalog-only change on PostgreSQL 11+ (no table rewrite). No backfill.
-- Compatibility: an older server build ignores the new tables and the column, and its inserts into
-- users get false, so a rollback needs no database step.
-- Re-runnable: every statement is guarded with IF NOT EXISTS; COMMENT ON is idempotent.

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS personal_access_tokens (
  id              serial PRIMARY KEY,
  user_id         integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name            varchar(255) NOT NULL,
  slug            varchar(6) NOT NULL,
  part_a_hash     text NOT NULL,
  part_b_hash     text NOT NULL,
  part_b_salt     text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz,
  last_used_at    timestamptz,
  revoked_at      timestamptz,
  expired_seen_at timestamptz,
  CONSTRAINT personal_access_tokens_slug_unique UNIQUE (slug)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_personal_access_tokens_user_name
  ON personal_access_tokens (user_id, name) WHERE revoked_at IS NULL;

COMMENT ON TABLE personal_access_tokens IS 'One read-only personal access token (PAT) of a user, stored as hashes; written by the pat module, revoked and expired rows deleted by the retention job.';
COMMENT ON COLUMN personal_access_tokens.slug IS 'Public id part of the token value (lhp_<slug>-<part A>-<part B>); a request finds the row by it.';
COMMENT ON COLUMN personal_access_tokens.part_a_hash IS 'Argon2id PHC string of part A of the token.';
COMMENT ON COLUMN personal_access_tokens.part_b_hash IS 'Hex salted SHA3-256 of part B of the token, compared before the slow check of part A.';
COMMENT ON COLUMN personal_access_tokens.expires_at IS 'Expiry chosen by the user; NULL = none chosen. The token really ends at the earlier of this and created_at plus the current maximum lifetime, which is computed and never written here.';
COMMENT ON COLUMN personal_access_tokens.last_used_at IS 'Time of the latest request with the token, written in batches; NULL = never used.';
COMMENT ON COLUMN personal_access_tokens.revoked_at IS 'When the owner or an admin revoked the token; NULL = not revoked.';
COMMENT ON COLUMN personal_access_tokens.expired_seen_at IS 'When the retention job first saw the token expired; its deletion counts from here. NULL = not seen expired; cleared when a higher maximum lifetime makes the token valid again.';

CREATE TABLE IF NOT EXISTS pat_usage_hourly (
  hour          timestamptz NOT NULL,
  token_id      integer NOT NULL REFERENCES personal_access_tokens(id) ON DELETE CASCADE,
  user_id       integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_count integer NOT NULL DEFAULT 0,
  refused_count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, token_id)
);

CREATE INDEX IF NOT EXISTS idx_pat_usage_hourly_token_hour ON pat_usage_hourly (token_id, hour);
CREATE INDEX IF NOT EXISTS idx_pat_usage_hourly_user_hour ON pat_usage_hourly (user_id, hour);

COMMENT ON TABLE pat_usage_hourly IS 'Number of requests made with one personal access token in one hour; added up by the pat module, old rows deleted by the retention job.';
COMMENT ON COLUMN pat_usage_hourly.hour IS 'Start of the hour the row counts.';
COMMENT ON COLUMN pat_usage_hourly.user_id IS 'Owner of the token, copied for filtering by user.';
COMMENT ON COLUMN pat_usage_hourly.request_count IS 'All requests with the token, refused ones included.';
COMMENT ON COLUMN pat_usage_hourly.refused_count IS 'The part of request_count that the server refused.';

ALTER TABLE users ADD COLUMN IF NOT EXISTS pat_allowed boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN users.pat_allowed IS 'true = an admin allowed this user to create and use personal access tokens; it has an effect only while they are on for the installation.';
