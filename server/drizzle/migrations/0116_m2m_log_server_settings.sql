-- 0116_m2m_log_server_settings: storage for the M2M API and a general store of server settings.
--
-- 1. server_settings: key/value store of installation-wide settings that an admin changes at
--    runtime. A missing row means the default of the code that reads the key.
-- 2. m2m_log: the history of the M2M API: successful and failed calls, refused calls (counted per
--    address, reason and time window) and changes of the admin switch.
-- 3. password_reset_tokens.emailed: tells a link that went to the mailbox from one that was handed
--    over by an admin or a platform; only the first proves access to the mailbox.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN with a constant default
-- is a catalog-only change on PostgreSQL 11+ (no table rewrite). No backfill.
-- Compatibility: an older server build ignores the new tables and the column, and its inserts into
-- password_reset_tokens get false, so a rollback needs no database step.
-- Re-runnable: every statement is guarded with IF NOT EXISTS; COMMENT ON is idempotent.

SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS server_settings (
  key                text PRIMARY KEY,
  value              jsonb NOT NULL,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id integer REFERENCES users(id) ON DELETE SET NULL
);

COMMENT ON TABLE server_settings IS 'One installation-wide setting changed at runtime, as key and JSON value; written by ServerSettingsService. A missing row means the default of the code that reads the key.';
COMMENT ON COLUMN server_settings.updated_by_user_id IS 'Who changed the setting last; NULL when that user was deleted or the change had no user.';

CREATE TABLE IF NOT EXISTS m2m_log (
  id            bigserial PRIMARY KEY,
  kind          text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_at       timestamptz NOT NULL DEFAULT now(),
  ip            text NOT NULL,
  token_id      text,
  action        text,
  target        text,
  status        integer,
  error_code    text,
  actor_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  actor_email   text,
  reason        text,
  window_start  timestamptz,
  count         integer NOT NULL DEFAULT 1,
  CONSTRAINT m2m_log_kind_check CHECK (kind IN ('call', 'refused', 'switch'))
);

CREATE UNIQUE INDEX IF NOT EXISTS m2m_log_refused_unique
  ON m2m_log (ip, reason, window_start) WHERE kind = 'refused';
CREATE INDEX IF NOT EXISTS idx_m2m_log_created_at ON m2m_log (created_at);

COMMENT ON TABLE m2m_log IS 'One M2M API event: a call with a valid token, a counted group of refused calls, or a change of the admin switch; written by the m2m module, old rows deleted by the retention job.';
COMMENT ON COLUMN m2m_log.kind IS 'call = a call with a valid token (a change that was made, or a failure); refused = calls refused before reaching a route, counted; switch = an admin turned the M2M API on or off.';
COMMENT ON COLUMN m2m_log.last_at IS 'Time of the latest call counted in the row; equals created_at when the row is a single event.';
COMMENT ON COLUMN m2m_log.ip IS 'Caller address. In refused rows an IPv6 address is grouped by /64, and "other" stands for the addresses over the per-window cap.';
COMMENT ON COLUMN m2m_log.token_id IS 'Public id part of the M2M token, never the token itself. NULL when no known token was sent; in a refused row with reason m2m_disabled, the token of the latest call.';
COMMENT ON COLUMN m2m_log.action IS 'Action id from the M2M_ACTIONS list in the server code.';
COMMENT ON COLUMN m2m_log.target IS 'Readable text naming what the call was about.';
COMMENT ON COLUMN m2m_log.status IS 'HTTP status of the answer.';
COMMENT ON COLUMN m2m_log.actor_user_id IS 'Admin who changed the switch; NULL for calls and after that user was deleted.';
COMMENT ON COLUMN m2m_log.actor_email IS 'Email of the admin who changed the switch, copied so that it survives deletion of the user.';
COMMENT ON COLUMN m2m_log.reason IS 'Only for refused: wrong_token, missing_token, throttled or m2m_disabled.';
COMMENT ON COLUMN m2m_log.window_start IS 'Only for refused: start of the time window whose calls the row counts.';
COMMENT ON COLUMN m2m_log.count IS 'Number of calls in the row; above 1 only for refused.';

ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS emailed boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN password_reset_tokens.emailed IS 'true = the link was sent to the user''s mailbox, so using it confirms the email; false = handed over by an admin or a platform, or issued before this column existed.';
