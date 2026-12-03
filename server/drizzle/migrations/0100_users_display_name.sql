-- Display name of a user, as sent by the identity provider (auth mode cognito-oauth).
--
-- Additive only: a nullable text column without a default, so existing rows stay NULL (no
-- backfill; a row fills on its next Cognito sign-in) and no table rewrite is needed. No index:
-- the column is never filtered on. Older server builds never select it; a downgrade leaves an
-- unused nullable column.
-- Lock profile: a brief ACCESS EXCLUSIVE lock on users (catalog-only change).
-- Re-runnable: IF NOT EXISTS. Rollback: ALTER TABLE users DROP COLUMN display_name.

ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name text;

COMMENT ON COLUMN users.display_name IS 'Display name from the identity provider, written on each Cognito sign-in when the provider sends one; NULL = none known (the UI shows the email). Never cleared by a sign-in without a name.';
