-- Safe context of a secret finding: what the value was assigned to and what it looks like.
--
-- Additive only: a nullable jsonb column without a default, so existing rows stay NULL and no
-- table rewrite is needed. No data is changed here: the scan job fills the column when it
-- re-scans a transcript (the rule-set version bump 1 -> 2 makes it re-scan every transcript).
-- No index: the column is never filtered on. Older server builds never select it; a downgrade
-- leaves an unused nullable column.
-- Lock profile: a brief ACCESS EXCLUSIVE lock on secret_findings (catalog-only change).
-- Re-runnable: IF NOT EXISTS; COMMENT ON is idempotent.
-- Rollback: ALTER TABLE secret_findings DROP COLUMN context.

ALTER TABLE secret_findings ADD COLUMN IF NOT EXISTS context jsonb;

COMMENT ON COLUMN secret_findings.context IS 'Safe context of the found value, never the value or a text snippet: {key?, container?, shape?: {len, charset}, keyword?} - the sanitised identifier the value was assigned to, its container (json, url-query, env, cli-flag, header, yaml, text), its length and character class, and the keyword that triggered a keyword rule. NULL = scanned before this column existed (the UI uses plain wording).';
