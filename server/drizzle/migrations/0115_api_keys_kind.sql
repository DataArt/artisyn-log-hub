-- 0115_api_keys_kind: VS Code sign-in tokens live in api_keys (2026-12-19 vscode-extension, FR-12
-- remote sign-in).
--
-- The VS Code extension signs in to a remote Log Hub through the browser (PKCE) and gets a token
-- that authenticates its API calls and its embedded frames as the user (Authorization: Bearer).
-- Such a token is an api_keys row of kind 'vscode', so it is listed, renamed and revoked in My API
-- Keys like any other key, reuses the key format, the failed-key throttle and the revocation cache.
-- Only a 'vscode' key is accepted as a Bearer sign-in: a hook key (kind 'hook', stored in plain
-- files inside repositories) never grants web-UI access.
--
-- 1. api_keys.kind: text NOT NULL DEFAULT 'hook', CHECK kind IN ('hook', 'vscode'). Every existing
--    row becomes 'hook', which is exactly what it is.
--
-- Lock profile: SET LOCAL lock_timeout bounds every lock wait to 5 s; on a timeout the startup
-- fails and is retried on the next start, with no data changed. ADD COLUMN with a constant default
-- is a catalog-only change on PostgreSQL 11+ (no table rewrite); api_keys holds a few rows per user.
-- Compatibility: an older server build ignores the column, and its inserts get 'hook'.
-- Re-runnable: every statement is guarded (IF NOT EXISTS; the constraint in a DO block; COMMENT ON
-- is idempotent).
-- Rollback: ALTER TABLE api_keys DROP COLUMN kind (VS Code tokens then become plain hook keys;
-- revoke them first in My API Keys).

SET LOCAL lock_timeout = '5s';

ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'hook';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'api_keys_kind_check') THEN
    ALTER TABLE api_keys ADD CONSTRAINT api_keys_kind_check CHECK (kind IN ('hook', 'vscode'));
  END IF;
END $$;

COMMENT ON COLUMN api_keys.kind IS 'hook = a hook / installer upload key; vscode = a VS Code extension sign-in token issued by POST /api/v1/vscode/auth/token (PKCE), the only kind accepted as Authorization: Bearer for web-UI and API access as the user.';
